<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/scenara-lockup-stacked-dark.svg">
    <img src="brand/scenara-lockup-stacked.svg" alt="SCENARA" width="200">
  </picture>
</p>

# SCENARA

SCENARA is an app for writing screenplays. It formats your script as you
type, works offline, and keeps everything on your own computer. You don't
need an account.

## Download

Get the latest version from the
[releases page](https://github.com/scenara8/scenara/releases).

| Your computer | Download |
|---|---|
| Mac with Apple silicon (M1 or newer) | the file ending in `aarch64.dmg` |
| Mac with Intel | the file ending in `x64.dmg` |
| Windows 10 or 11 | the file ending in `x64-setup.exe` |
| Ubuntu, Debian, Mint | the `.deb` |
| Fedora, openSUSE | the `.rpm` |
| Arch, Manjaro, EndeavourOS | the `.pkg.tar.zst` |
| Any other Linux | the `.AppImage` |

On Arch, install it with:

```sh
sudo pacman -U scenara-bin-*.pkg.tar.zst
```

The release also has the `PKGBUILD` it was made from, if you'd rather
build it yourself with `makepkg -si`.

### Opening it the first time

The app isn't signed by Apple or Microsoft yet, so your computer will
warn you the first time you open it.

- **Mac:** right-click the app, choose **Open**, then **Open** again. If
  it says the app is damaged, run this in Terminal and try again:

  ```sh
  xattr -dr com.apple.quarantine /Applications/SCENARA.app
  ```

- **Windows:** if a blue "Windows protected your PC" box appears, click
  **More info**, then **Run anyway**.

After that, it opens normally.

### Where your work is saved

Your projects stay on your computer, in this folder:

- **Mac:** `~/Library/Application Support/app.scenara.desktop`
- **Windows:** `%APPDATA%\app.scenara.desktop`
- **Linux:** `~/.local/share/app.scenara.desktop`

To back up everything, copy that folder. You can also export any
screenplay as a PDF, a Final Draft file (.fdx) or a Fountain file, and
import Final Draft and Fountain files.

## For developers

You'll need [Go](https://go.dev), [Node 24](https://nodejs.org) with
[pnpm](https://pnpm.io), and [Rust](https://rustup.rs).

```sh
pnpm install
pnpm dev:desktop          # run the app while you work on it
pnpm --dir desktop build  # build an installer for your computer
```

The installer ends up in `desktop/src-tauri/target/release/bundle/`.

Before opening a pull request, run the checks:

```sh
go vet ./... && go test -race ./...
pnpm check && pnpm test
```

### How it fits together

The desktop app is a [Tauri](https://tauri.app) window showing a React
interface (`web/`). Behind it, a small Go program (`cmd/scenara-sidecar`)
saves your projects in a local SQLite database. The screenplay formatting
rules live in `spec/`, and Go and TypeScript both follow them.

There is also a server version (`cmd/scenara-server`) for writing
together and syncing across computers. It works, but it isn't hosted
anywhere yet, so the desktop app is the way to use SCENARA for now. To
run it locally, see [docs/server.md](docs/server.md).

More about the plans and design:

- [What SCENARA is for](docs/SPEC.md)
- [How it's built](docs/ARCHITECTURE.md)
- [Decisions we've made, and why](docs/adr/)

### Making a release

1. Change the version number in `desktop/src-tauri/tauri.conf.json` and
   `desktop/src-tauri/Cargo.toml`, and merge that change.
2. Tag it and push the tag:

   ```sh
   git checkout main && git pull
   git tag v0.2.0 && git push origin v0.2.0
   ```

3. GitHub builds the app for every system and puts it in a draft release.
   Check it, then click **Publish release**.

The tag has to match the version number, or the build stops.

## License

MIT. See [LICENSE](LICENSE).
