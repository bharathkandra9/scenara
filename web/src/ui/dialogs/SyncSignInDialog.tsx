import { Copy, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useApp } from "../app/context";
import { Button, Spinner } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { Callout } from "../components/Feedback";
import { useToast } from "../components/Toast";
import { signInNotice } from "../pages/signIn";
import { errorMessage } from "../useAsync";

export interface SyncSignInDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Messages for the sidecar's own reasons; the server's come from signInNotice. */
function failureText(code: string | undefined): string {
  if (code === "unreachable") return "The server could not be reached to finish signing in. Check your connection and try again.";
  if (code === "expired") return "Signing in took too long. Please try again.";
  const notice = signInNotice(new URLSearchParams({ error: code ?? "unavailable" }), undefined);
  return notice ? `${notice.title}. ${notice.body}` : "Signing in did not complete.";
}

/**
 * Signs the desktop app in to a SCENARA server, in the system browser, so
 * projects can sync with the account and be shared.
 */
export function SyncSignInDialog({ open, onOpenChange }: SyncSignInDialogProps) {
  const { desktop } = useApp();
  const toast = useToast();
  const status = desktop?.account?.signIn;
  const known = desktop?.account?.account?.server || desktop?.account?.defaultServer || "";
  const [server, setServer] = useState(known);
  const [error, setError] = useState<string>();
  const [authorizeUrl, setAuthorizeUrl] = useState<string>();
  const [busy, setBusy] = useState(false);
  const wasWaiting = useRef(false);

  useEffect(() => {
    if (open) {
      setServer(known);
      setError(undefined);
      setAuthorizeUrl(undefined);
    }
    // Only when opened: typing must not be overwritten.
  }, [open]);

  // Close when the sign-in in the browser completes.
  const waiting = status?.status === "waiting";
  useEffect(() => {
    if (!open) return;
    if (wasWaiting.current && !waiting && desktop?.signedIn) {
      toast.success("Signed in", `Syncing with ${desktop.account?.account?.user.email ?? "your account"}`);
      onOpenChange(false);
    }
    wasWaiting.current = waiting;
  }, [open, waiting, desktop, toast, onOpenChange]);

  if (!desktop) return null;

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      setAuthorizeUrl(await desktop.client.signIn(server));
      await desktop.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    await desktop.client.cancelSignIn().catch(() => {});
    await desktop.refresh().catch(() => {});
    setAuthorizeUrl(undefined);
  };

  const close = (o: boolean) => {
    if (!o && waiting) void cancel();
    onOpenChange(o);
  };
  const description = "Keep projects in your account, work on them from any device, and write together with others. Projects stay on this computer too.";

  if (waiting) {
    return (
      <Dialog open={open} onOpenChange={close} title="Sign in to sync" description={description}
        footer={<Button onClick={() => void cancel()}>Cancel</Button>}>
        <div style={{ display: "grid", gap: "var(--space-4)" }}>
          <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center" }}>
            <Spinner size={18} label="Waiting for the browser" />
            <div>
              <strong>Finish signing in in your browser</strong>
              <p className="subtle" style={{ margin: 0, fontSize: "var(--text-sm)" }}>A sign-in page for {server} has opened. This window updates when you’re done.</p>
            </div>
          </div>
          {authorizeUrl && (
            <Button icon={Copy} onClick={() => void navigator.clipboard.writeText(authorizeUrl).then(() => toast.success("Link copied", "Paste it into your browser"))}>
              Browser didn’t open? Copy the link
            </Button>
          )}
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onOpenChange={close} title="Sign in to sync" description={description}
      onSubmit={(e) => void start(e)}
      footer={<>
        <Button onClick={() => onOpenChange(false)}>Not now</Button>
        <Button variant="primary" type="submit" icon={ExternalLink} busy={busy}>Continue in browser</Button>
      </>}>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        {status?.status === "failed" && !error && <Callout tone="danger">{failureText(status.error)}</Callout>}
        {error && <Callout tone="danger">{error}</Callout>}
        <label className="field">
          <span className="field-label">Server</span>
          <input className="input" type="url" required placeholder="https://scenara.example.com" value={server}
            onChange={(e) => setServer(e.target.value)} autoFocus />
          <span className="field-hint">The address of the SCENARA server you use. You sign in there, in your browser.</span>
        </label>
      </div>
    </Dialog>
  );
}
