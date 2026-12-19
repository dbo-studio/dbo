# Security

DBO Studio security behavior depends heavily on **deployment mode**. Treat local/desktop and internet-facing server deployments differently.

## Trust model

| Deployment | Assumption | Risk if exposed to network |
| ---------- | ---------- | --------------------------- |
| Desktop / local dev (`none`) | User at the keyboard owns the machine; anonymous auto-session | Low locally — **do not** expose on a network |
| Web `local` | Per-user principals; HttpOnly `dbo_session`; connection ownership = user id | Medium on LAN; use TLS on the public internet |
| Public server | Untrusted clients | **High without `local` auth** — set `APP_AUTH_MODE=local` and terminate TLS |

Without local auth (`none`), the API issues an owner session to any client that can reach the port. That is intentional for local development but **must not** be exposed on the public internet.

Desktop (`APP_CLIENT=desktop`) never shows login; `owner_id` stays `"desktop"`.

## Local authentication

When auth mode is `local`:

1. Clients sign in with email/password; the API sets an HttpOnly `dbo_session` cookie.
2. All `/api/*` routes require a valid session (except login/health).
3. CORS allows only `APP_ALLOWED_ORIGINS` (localhost is **not** auto-trusted in this mode).

### Session

- Cookie: `dbo_session`, HttpOnly, SameSite=Lax, Secure on HTTPS (or when `APP_PUBLIC_URL` is https).
- Idle TTL 24h; absolute TTL 7d; logout deletes the server row; login/password change rotates the session.
- Login, TOTP, setup and password change allow 10 requests per minute per client IP and endpoint.
- Database errors during session lookup return 500 — they do not silently mint a new owner.

### First admin

- With `APP_AUTH_MODE=local` and no user, the UI shows a one-time setup screen. It needs a random token that the server prints at startup (stderr and log), so only someone with access to the server output can create the admin. The token is compared in constant time and cleared once used.
- `APP_ADMIN_EMAIL` + `APP_ADMIN_PASSWORD` seed the first admin at startup; that password must change before data APIs.
- Passwords must be 8–40 characters and include a letter and a number.
- Seed env is ignored after users exist.
- Passwords hashed with bcrypt; never logged.

### Turning login off

`APP_AUTH_MODE=none` with existing users makes every client act as the oldest active admin, including its remembered connection passwords. Only do this on a host no one else can reach.

### Roles and permissions

- `admin` \| `member` roles. Administration → Users is admin-only.
- Per-user permissions (toggle in Administration): **Create connection**, **AI settings**, **MCP settings**. Admins implicitly have all permissions.
- AI provider configuration is **per user** (`owner_id` on `ai_providers`). MCP settings are also stored per user (`mcp_settings.owner_id`).
- Feature flags (Administration → Users): **Terminal (CLI)**, **Import**, **Export**, **AI use**. Terminal is off for members by default; the other
  three stay on for existing users. The API enforces them (`/api/cli/run`, `/nosql/tools/cli/run`, import/export jobs, AI chat/complete), not just the UI.
- The terminal adds no database capability: lines run through the same Safe Mode and history paths as the editors. It also refuses SQL that reaches
  the database host (`COPY … PROGRAM`, `pg_read_file`, `INTO OUTFILE`, `LOAD DATA`, `ATTACH`, …), times out after 30 s, allows one statement in flight per
  user, and writes an audit line per statement (NoSQL input is redacted because lines like `AUTH` carry secrets; SQL is truncated). Terminal output is
  sanitized so data cannot move the cursor or restyle the screen.
- **MongoDB** filters and terminal commands refuse server-side JavaScript and writes outside the browsed collection (`$where`, `$function`, `$accumulator`, `$out`, `$merge`, `mapReduce`, `eval`, `drop`). The terminal is a JSON-argument parser, not a JavaScript engine.
- **Production tag**: a connection with environment `prod` rejects every non-read operation (SQL and NoSQL) with `safe_mode_prod_locked` until the user
  types the connection name (15 min window, per user and connection, in memory only). Lifting the tag needs the same unlock.
- SQL ACL is **not** in DBO (DB GRANT + Safe Mode).

### Two-factor authentication (TOTP)

Users can enable TOTP in Settings → Security (authenticator apps such as Google Authenticator). Sign-in becomes a two-step flow: password, then 6-digit code. Admins can disable 2FA for a user from Administration → Users.

### Connection sharing

Only **admins** can grant or revoke catalog shares (Administration → Users → Share connections). The connection context menu no longer exposes sharing.

Saved queries, query history, and AI chats are **per user**, even on a shared connection. Members without the matching permission cannot create connections, configure AI/MCP, download server logs, or factory-reset the app database.

Browser UI state (theme, tabs, tree, connection order) is stored in `localStorage` keys scoped by user id (`dbo:{userId}:…`). It is not synced to the server.

### Explicit non-goals (M1)

OIDC, proxy headers, CSRF tokens, LDAP, shared auth token mode, desktop-as-remote-client.

## Safe Mode

Safe Mode adds a bcrypt-hashed app password that gates destructive SQL and grid edits. Configure in Settings → Security.

- Applies to write operations when enabled
- Re-prompts after sensitive actions in e2e-covered flows
- Stored in app metadata SQLite — not the same as login passwords

## Secret store

Connection passwords and similar credentials are encrypted at rest:

- AES-GCM with a key file (`APP_SECRET_KEY_PATH` or default under app data dir)
- Key file created with mode `0600`
- Passwords are never returned in API responses or logs

AI provider API keys are encrypted when a cipher key is available; failed encryption rejects the update rather than storing plaintext.

## Shared connections (web / local auth)

Team deploys can share **connection catalog** metadata (host, port, database, SSL, name) with other DBO users. Catalog roles `viewer` and `editor` control who can use vs edit the card and ACL — they are **not** SQL read-only and they do not replace database `GRANT`.

- Default: each user supplies their own DB password (prompt + optional remember under that user).
- Opt-in: the owner may also share the remembered DB password (vault). Anyone entitled then uses that database identity until they set a personal override.
- Shared passwords are encrypted with the same `app_secret.key`. Anyone who can read the volume and the key can decrypt that vault — treat password sharing as a blast-radius choice, not a substitute for DB roles or TLS.
- APIs never return password plaintext or ciphertext. Personal secrets are not readable by other users, including connection editors.
- Desktop (`APP_CLIENT=desktop`) does not share connections.

## MCP tokens

MCP access uses hashed tokens in the app database. Token comparison uses constant-time checks. Configure MCP in Settings → AI; public URL must match [Configuration](configuration.md) (`APP_PUBLIC_URL` / `APP_MCP_PUBLIC_URL`).

## SQL safety

- **sqlguard** classifies statements (read vs write) before execution on guarded paths.
- Safe Mode blocks writes when enabled.
- Grid filters/sorts use allow-listed operators and quoted identifiers.
- Export `SavePath` on web rejects `..`, absolute paths, and paths outside `exports/`.
- MCP execute path uses read-only AST validation with injected limits.

## Jobs and exports

- Export output on web is confined to `exports/` under app data.
- `GET /jobs/:id/result` refuses to read files outside that directory.
- Job cancel uses conditional status updates to avoid races with completion.

## Logs endpoint

`GET /api/config/logs` requires a validated session. In `local` mode this implies prior login.

## Hardening checklist (public deployment)

- [ ] TLS termination at reverse proxy
- [ ] `APP_AUTH_MODE=local`, first admin created before the port is public
- [ ] `APP_PUBLIC_URL` matches public origin
- [ ] `APP_ALLOWED_ORIGINS` lists only trusted frontends
- [ ] Persistent volume backed up (`dbo.db`, `app_secret.key`)
- [ ] Safe Mode enabled if operators share the instance
- [ ] Firewall restricts database connections to known hosts
- [ ] Shared-password vault off unless the squad truly needs one DB identity

## Reporting issues

Report security issues responsibly via GitHub Issues with minimal reproduction — avoid posting live credentials or production tokens.

## Related

- [configuration.md](./configuration.md)
- [Enable local authentication](configuration.md#enable-local-auth)
