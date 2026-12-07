# Running the server

The desktop app doesn't need a server. You only need one to use SCENARA in
a web browser, to sync projects between computers, or to write with other
people.

## Trying it on your computer

You'll need Docker as well as the tools in the README. Docker runs the
database, and SeaweedFS, which stores storyboard pictures the way S3 would.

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

To run without picture storage, set `SCENARA_DEV_NO_IMAGES=1`. Storyboards
then say that pictures can't be saved on this server.

To stop the database and SeaweedFS, run `docker compose down`. Add `-v` to
delete their data too.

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

### Storyboard pictures

Pictures for storyboards are kept in S3, or in anything that speaks the S3
API (Cloudflare R2, Backblaze B2, MinIO, SeaweedFS and others). Without
these settings the server still runs, but nobody can add pictures to a
storyboard on it.

```sh
SCENARA_SERVER_IMAGES_S3_ENDPOINT=s3.eu-west-1.amazonaws.com
SCENARA_SERVER_IMAGES_S3_REGION=eu-west-1
SCENARA_SERVER_IMAGES_S3_BUCKET=scenara-pictures
SCENARA_SERVER_IMAGES_S3_ACCESS_KEY_ID=...
SCENARA_SERVER_IMAGES_S3_SECRET_ACCESS_KEY_FILE=/run/secrets/s3
```

- The endpoint is a host name and port, with no `https://`. Set
  `SCENARA_SERVER_IMAGES_S3_INSECURE=true` only for a server on your own
  machine that has no HTTPS.
- `SCENARA_SERVER_IMAGES_S3_PATH_STYLE=true` is needed by some
  S3-compatible services that don't support bucket names in the host name.
- `SCENARA_SERVER_IMAGES_S3_PREFIX` puts everything under a folder, if the
  bucket is shared with something else.
- The bucket must already exist, and the server checks that it can reach it
  when it starts. The key needs to read, write, list and delete objects.
  Keep the bucket private: pictures only go out through the server, to
  people who can open the project.
- A picture can be up to 5 MB, and a project can hold 1 GB of pictures.
  Change these with `SCENARA_SERVER_MAX_IMAGE_BYTES` and
  `SCENARA_SERVER_MAX_PROJECT_IMAGE_BYTES`.
- Deleting a project deletes its pictures. A picture that's removed from a
  storyboard stays in the bucket until its project is deleted, so it still
  counts towards the project's 1 GB.

The desktop app keeps pictures as files next to its database and has no
limit.

Every setting and its default is listed in `internal/server/config.go`.

## Syncing the desktop app with your server

In the desktop app, open **Preferences > Sync with a server** and enter
your server's address. Sign in, then choose which projects to sync.

## More checks for developers

The database tests need the development database, and the S3 tests need
SeaweedFS:

```sh
docker compose up -d --wait postgres seaweedfs
docker compose run --rm seaweedfs-buckets
SCENARA_TEST_DATABASE_URL="postgres://scenara:scenara@127.0.0.1:54320/scenara_test?sslmode=disable" \
SCENARA_TEST_S3_ENDPOINT=127.0.0.1:8333 SCENARA_TEST_S3_INSECURE=true \
SCENARA_TEST_S3_BUCKET=scenara-test SCENARA_TEST_S3_ACCESS_KEY_ID=scenara \
SCENARA_TEST_S3_SECRET_ACCESS_KEY=scenara-dev-secret \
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
