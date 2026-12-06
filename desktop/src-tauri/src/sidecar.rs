//! Launches the Go sidecar and holds the connection details it prints.
//!
//! The protocol is described in internal/sidecar/sidecar.go: the sidecar
//! prints one JSON handshake line on stdout and runs until its stdin
//! closes. Keeping stdin open for the life of the app means the sidecar
//! also stops if the app crashes.

use std::fmt;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// The handshake protocol version this shell understands.
const HANDSHAKE_PROTOCOL: u32 = 1;

/// Where and how the webview reaches the sidecar.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Connection {
    pub url: String,
    pub token: String,
}

#[derive(Deserialize)]
struct Handshake {
    protocol: u32,
    url: String,
    token: String,
}

/// What `Sidecar::start` needs.
pub struct Options {
    pub binary: PathBuf,
    pub data_dir: PathBuf,
    pub allowed_origins: Vec<String>,
    pub startup_timeout: Duration,
    pub shutdown_timeout: Duration,
}

#[derive(Debug)]
pub enum Error {
    Spawn(std::io::Error),
    NoHandshake(String),
    BadHandshake(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Spawn(e) => write!(f, "start sidecar: {e}"),
            Error::NoHandshake(why) => write!(f, "sidecar did not start: {why}"),
            Error::BadHandshake(why) => write!(f, "sidecar handshake rejected: {why}"),
        }
    }
}

impl std::error::Error for Error {}

/// A running sidecar. Call `stop` when the app exits.
pub struct Sidecar {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    shutdown_timeout: Duration,
    connection: Connection,
}

impl Sidecar {
    /// Starts the sidecar and waits for its handshake.
    pub fn start(options: &Options) -> Result<Sidecar, Error> {
        let mut command = Command::new(&options.binary);
        command
            .env(
                "SCENARA_SIDECAR_ALLOWED_ORIGINS",
                options.allowed_origins.join(","),
            )
            .env("SCENARA_SIDECAR_DATA_DIR", &options.data_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = command.spawn().map_err(Error::Spawn)?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        if let Some(stderr) = stderr {
            // The sidecar logs JSON lines on stderr; pass them on.
            thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    eprintln!("[sidecar] {line}");
                }
            });
        }

        let (sender, receiver) = mpsc::channel();
        if let Some(stdout) = stdout {
            thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                let result = reader.read_line(&mut line).map(|_| line);
                // The receiver may have given up waiting; nothing to do then.
                let _ = sender.send(result);
                // Drain anything else so the sidecar never blocks on a full pipe.
                let _ = std::io::copy(&mut reader, &mut std::io::sink());
            });
        }

        let mut sidecar = Sidecar {
            child: Mutex::new(Some(child)),
            stdin: Mutex::new(stdin),
            shutdown_timeout: options.shutdown_timeout,
            connection: Connection {
                url: String::new(),
                token: String::new(),
            },
        };
        let line = match receiver.recv_timeout(options.startup_timeout) {
            Ok(Ok(line)) if !line.trim().is_empty() => line,
            Ok(Ok(_)) => {
                return Err(
                    sidecar.fail(Error::NoHandshake("it exited without a handshake".into()))
                );
            }
            Ok(Err(e)) => return Err(sidecar.fail(Error::NoHandshake(e.to_string()))),
            Err(_) => {
                return Err(sidecar.fail(Error::NoHandshake(
                    "timed out waiting for the handshake".into(),
                )));
            }
        };
        match parse_handshake(&line) {
            Ok(connection) => {
                sidecar.connection = connection;
                Ok(sidecar)
            }
            Err(e) => Err(sidecar.fail(e)),
        }
    }

    pub fn connection(&self) -> &Connection {
        &self.connection
    }

    /// Closes the sidecar's stdin, which asks it to shut down, and kills it
    /// if it is still running after the shutdown timeout.
    pub fn stop(&self) {
        drop(lock(&self.stdin).take());
        let Some(mut child) = lock(&self.child).take() else {
            return;
        };
        let deadline = Instant::now() + self.shutdown_timeout;
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => break,
            }
        }
        let _ = child.kill(); // it may have exited between the checks
        let _ = child.wait();
    }

    fn fail(&self, error: Error) -> Error {
        self.stop();
        error
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        self.stop();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    // A panic while holding the lock leaves the data usable here.
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Parses and checks the handshake line. The URL must be loopback HTTP, so
/// a tampered binary cannot point the webview somewhere else.
fn parse_handshake(line: &str) -> Result<Connection, Error> {
    let handshake: Handshake =
        serde_json::from_str(line.trim()).map_err(|e| Error::BadHandshake(e.to_string()))?;
    if handshake.protocol != HANDSHAKE_PROTOCOL {
        return Err(Error::BadHandshake(format!(
            "protocol {} is not supported",
            handshake.protocol
        )));
    }
    let loopback = ["http://127.0.0.1:", "http://[::1]:"];
    if !loopback
        .iter()
        .any(|prefix| handshake.url.starts_with(prefix))
    {
        return Err(Error::BadHandshake("url is not a loopback address".into()));
    }
    if handshake.token.len() < 16 {
        return Err(Error::BadHandshake("token is too short".into()));
    }
    Ok(Connection {
        url: handshake.url,
        token: handshake.token,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_a_valid_handshake() {
        let got = parse_handshake(
            r#"{"protocol":1,"url":"http://127.0.0.1:5000","token":"ABCDEFGHIJKLMNOPQRSTUVWXYZ"}"#,
        )
        .unwrap();
        assert_eq!(got.url, "http://127.0.0.1:5000");
    }

    #[test]
    fn rejects_bad_handshakes() {
        for line in [
            "",
            "not json",
            r#"{"protocol":2,"url":"http://127.0.0.1:5000","token":"ABCDEFGHIJKLMNOPQRSTUVWXYZ"}"#,
            r#"{"protocol":1,"url":"http://evil.example:5000","token":"ABCDEFGHIJKLMNOPQRSTUVWXYZ"}"#,
            r#"{"protocol":1,"url":"https://127.0.0.1:5000","token":"ABCDEFGHIJKLMNOPQRSTUVWXYZ"}"#,
            r#"{"protocol":1,"url":"http://127.0.0.1:5000","token":"short"}"#,
        ] {
            assert!(parse_handshake(line).is_err(), "accepted {line:?}");
        }
    }
}
