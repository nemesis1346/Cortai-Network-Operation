# Running the NOC server

The real backend, replacing `server/stub.ts` step by step. Code in `server/noc/`, schema in
`server/noc/migrations/`. Step 1 of the server plan (10 Dec) is the skeleton: the database, the
migrations, the config file and the Docker setup. It answers `GET /api/health` only; the console's
endpoints arrive with steps 2 and 3, so until then the console it serves can't sign in.

## Everything in Docker

Four containers (`compose.yaml`): the server, Postgres, go2rtc, and Caddy (HTTPS, the console's files,
`/api/*` to the server). The same file runs on a laptop and on the datacentre VM.

```bash
cp deploy/.env.example deploy/.env       # set POSTGRES_PASSWORD at least
docker compose -f deploy/compose.yaml up -d --build
curl -k https://localhost/api/health     # {"status":"ok","schema":"001_init.sql",...}
docker compose -f deploy/compose.yaml logs -f server
```

- **Ports:** 80 and 443 (Caddy), and 8555 TCP/UDP (go2rtc's WebRTC media). Postgres and go2rtc's API
  aren't published; only the server reaches them.
- **HTTPS:** `NOC_DOMAIN=localhost` uses Caddy's own local certificate (`-k` above, or trust it in the
  browser). A real host name gets a real certificate, if the VM can reach Let's Encrypt; otherwise give
  Caddy the datacentre's certificate.
- **Data** lives in Docker volumes: `pgdata` (the database), `snapshots` (A1000 JPEGs, from step 4),
  `caddy_data` (certificates). `docker compose down` keeps them; `down -v` deletes them.

## Without Docker (development)

Any Postgres 15+ will do. One way:

```bash
docker run -d --name noc-pg -e POSTGRES_USER=noc -e POSTGRES_PASSWORD=noc -e POSTGRES_DB=noc \
  -p 55432:5432 postgres:17-alpine
DATABASE_URL=postgres://noc:noc@localhost:55432/noc NOC_CONFIG=deploy/noc.config.example.json \
  NOC_MODE=dev PORT=8080 npm run server
```

`npm run server` also reads these from `noc-console/.env` (git-ignored) when it exists; variables set in
the shell win over the file.

Tests against it: `NOC_TEST_DATABASE_URL=postgres://noc:noc@localhost:55432/noc npm test`. Each test
uses its own throwaway schema. Without the variable, the database tests are skipped; CI always runs
them.

## Environment

| Variable | Needed | What |
|---|---|---|
| `DATABASE_URL` | yes | `postgres://user:pass@host:5432/db` |
| `NOC_CONFIG` | yes | The config file below |
| `PORT`, `HOST` | | Default `8080`, `0.0.0.0` |
| `GO2RTC_URL` | | go2rtc's API, e.g. `http://go2rtc:1984` (the `/api/video` proxy, step 5) |
| `NOC_MODE` | | `production` (default) or `dev`: in dev, sign-in codes go to the log, not email (step 2) |
| `LOG_LEVEL` | | Default `info` |

Compose sets these from `deploy/.env` (`.env.example` lists them). Cookies and `Authorization`
headers are never logged.

## The config file: operators, sites, cameras, zones

One JSON file, loaded at every start (`server/noc/seed.ts`); `noc.config.example.json` shows the shape.
To change who can sign in or which cameras exist, edit the file and restart the server. What's in the
file is added or updated. What's gone from it is marked inactive, never deleted, because alerts,
incidents and the audit trail still point at it. A file with mistakes stops the server with every
mistake listed, and the database stays as it was.

The real file is `deploy/noc.config.json` (git-ignored; point `NOC_CONFIG_FILE` in `deploy/.env` at it).
Every load is written to the audit trail, with the file's sha256.

**Site API keys** (the A1000 sender, step 4): `npm run server:site-key` prints a new key and its sha256.
The key goes to the site's sender; only the sha256 goes in the config file, as `apiKeySha256`.

## The database

`server/noc/migrations/001_init.sql`, commented table by table. Migrations run at start, each once, in
a transaction. To change the schema, add `002_….sql`; never edit one that has shipped.

- **Append-only:** `audit_log` and `records` refuse `UPDATE`, `DELETE` and `TRUNCATE` in the database
  itself, whoever runs them.
- **Retention:** the `settings` row `retention` starts with `purge: false` (Yassine, 10 Dec: nothing is
  deleted automatically until Ravi decides). The purge job in step 7 does nothing while it's off.
