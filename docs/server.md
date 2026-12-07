# Running the server

The desktop app doesn't need a server. You only need one to use SCENARA in
a web browser, to sync projects between computers, or to write with other
people.

## Trying it on your computer

You'll need Docker as well as the tools in the README. Docker runs the
database.

```sh
pnpm --dir web dev:server --local-sign-in
```

Open http://localhost:1420. `--local-sign-in` uses a pretend sign-in
page, so you don't need a Google account.

To sign in with real Google accounts instead:

1. In the Google Cloud console, go to **APIs & Services > Credentials** and
   create an **OAuth client ID** of type **Web application**.
2. Add `http://localhost:1420/auth/callback` as a redirect URI.
3. Create a file called `.env.local` in the project folder (git ignores it)
   with:

   ```sh
   SCENARA_DEV_GOOGLE_CLIENT_ID=....apps.googleusercontent.com
   SCENARA_DEV_GOOGLE_CLIENT_SECRET=...
   ```

4. Run `pnpm --dir web dev:server`.

To stop the database, run `docker compose down`. Add `-v` to delete its data too.

## Running it for real

Build the web app with `pnpm --dir web build`, then start the server:

```sh
SCENARA_SERVER_PUBLIC_URL=https://scenara.example.com \
SCENARA_SERVER_DATABASE_URL=postgres://... \
SCENARA_SERVER_OIDC_ISSUER=https://accounts.google.com \
SCENARA_SERVER_OIDC_CLIENT_ID=....apps.googleusercontent.com \
SCENARA_SERVER_OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc \
SCENARA_SERVER_WEB_DIR="$PWD/web/dist" \
go run ./cmd/scenara-server
```

- Put it behind HTTPS.
- Register `https://<your address>/auth/callback` as the redirect URI with
  your sign-in provider.
- Google works, and so does any other OpenID Connect provider.
- The database is set up automatically when the server starts.

To let only people from your company sign in, add
`SCENARA_SERVER_ALLOWED_EMAIL_DOMAINS=your-company.com`. With Google, that
means accounts managed by your company's Google Workspace.

Every setting and its default is listed in `internal/server/config.go`.

## Syncing the desktop app with your server

In the desktop app, open **Preferences > Sync with a server** and enter
your server's address. Sign in, then choose which projects to sync.

## More checks for developers

The database tests need the development database:

```sh
docker compose up -d --wait
SCENARA_TEST_DATABASE_URL="postgres://scenara:scenara@127.0.0.1:54320/scenara_test?sslmode=disable" \
  go test -race ./...
```

Other useful commands:

```sh
staticcheck ./...                 # go install honnef.co/go/tools/cmd/staticcheck@latest
govulncheck ./...                 # go install golang.org/x/vuln/cmd/govulncheck@latest
sqlc generate                     # after changing a database query
pnpm --dir web api:types          # after changing api/openapi.yaml
go test ./internal/screenplay -update   # after an intended change to page layout
```
