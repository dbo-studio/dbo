# E2E Tests (Playwright)

Isolated Playwright suite for DBO Studio. Each `npm test` run boots an **ephemeral backend** (random port + temp SQLite) and a Vite frontend that proxies `/api` to that backend. Your personal app DB (`~/Library/Application Support/dbo/...`) is never used.

**Agents** must follow the [E2E QA rules](../.agents/rules/e2e-qa.md), [host execution rules](../.agents/rules/e2e-host-os.md), and [Playwright skill](../.agents/skills/e2e-playwright/SKILL.md).

**Inventory:** every spec file is listed in [`SPEC-CATALOG.md`](SPEC-CATALOG.md).

Run `npm run check:coverage` locally to check the [coverage matrix](coverage/capabilities.mjs). See the [testing guide](../docs/development/testing.md#ci) for the checks that run in GitHub Actions.

## Architecture

```
npm test
  └─ scripts/run-e2e.mjs
       ├─ start-stack.mjs
       │    ├─ go run . serve  (APP_PORT=random, APP_DATABASE_PATH=/tmp/dbo-e2e-*/dbo.db)
       │    └─ vite            (VITE_PORT=random, API_PROXY_TARGET=ephemeral API)
       ├─ playwright test
       └─ teardown (kill processes, rm temp dir)
```

## Prerequisites

| Service             | Notes                                                                      |
| ------------------- | -------------------------------------------------------------------------- |
| Go toolchain        | Builds/runs backend via `go run . serve`                                   |
| Frontend deps       | `cd frontend && npm install` (Vite is started from there)                  |
| Sample DBs          | `docker compose -f docker-compose.dev.yml up -d sample-pgsql sample-mysql sample-mssql sample-clickhouse sample-redis sample-mongo` (Redis on 46379 `REDIS_TEST_PORT`, MongoDB on 47017 `MONGO_TEST_PORT`) |
| SSH bastion (SSH e2e)| `docker compose -p dbo -f docker-compose.dev.yml up -d sample-sshd` (port 42222; `run-e2e` pins `SSH_KNOWN_HOSTS_PATH` in the ephemeral data dir) |
| TLS sample (SSL e2e)| `docker compose -f docker-compose.dev.yml up -d sample-pgsql-ssl` (port 45433) |
| Playwright browsers | `cd e2e && npx playwright install chromium`                                |

```bash
cp e2e/.env.example e2e/.env
# defaults use 127.0.0.1 + published compose ports
cd e2e && npm install
```

## Running

```bash
cd e2e

npm run test:auth                 # local auth M1 (E2E_LOCAL_AUTH=1; no sample DB)
npm test                          # all seven engine projects
npm run test:pg                   # tests/shared + tests/pg
npm run test:mysql                # tests/mysql
npm run test:sqlite               # tests/sqlite
npm run test:mssql                # tests/mssql — SQL Server (needs sample-mssql from docker-compose.dev.yml)
npm run test:clickhouse           # tests/clickhouse — ClickHouse (needs sample-clickhouse)
npm run test:redis                 # tests/redis — needs sample-redis from docker-compose.dev.yml
npm run test:mongo                 # tests/mongo — needs sample-mongo
npm run test:parallel -- --shards=sqlite:4   # split an engine into N shards (own stack each; default sqlite:3). Only shard engines whose tests do not share sample-DB state
npm run test:parallel            # every engine at once, one Playwright process each (E2E_JOBS=3 at a time; --projects=mysql,sqlite to pick); logs per engine
npm run test:ui                   # Playwright UI — all engines and shared specs
npm run test:ui:mysql             # UI filtered to MySQL only (also :pg / :sqlite)
npm test -- tests/sqlite/object-form-sqlite-edit-table.spec.ts
npm test -- tests/shared/connections.spec.ts
```

Object Form is **not** a separate aggregate script. It is deep coverage **inside** each engine suite (`test:pg` / `test:mysql` / `test:sqlite`). Do not reintroduce `test:object-form` that concatenates all engines into one serial job.

From `frontend/`, run `npm --prefix ../e2e test`.

Defaults: `workers=1`, `maxFailures=1`, traces/screenshots/videos on failure. Override workers with `PLAYWRIGHT_WORKERS`.

HTML report: `e2e/playwright-report/` after a run.

## Feature matrix

Prefer **one assertable scenario per `test()`**. Mega-files are split into small named tests (serial only for Object Form lifecycles / edit-table chains).

### Scenario groups (catalog)

Each row is a **product area**. Specs live under `tests/<engine>/`; see [`SPEC-CATALOG.md`](SPEC-CATALOG.md) for the full file list.

| Group | Representative specs | What it proves |
| ----- | -------------------- | -------------- |
| Harness / workspace | `shared/harness-smoke`, `workspace-*`, `split-view`, `command-palette` | Ephemeral stack, tabs, palette, split |
| Auth (local) | `shared/auth-*.spec.ts` (`npm run test:auth`) | Login, TOTP, admin users, shared connections |
| Connections / SQL editor | `connections`, `editor-context`, `query-*`, `query-format` | Connect, edit SQL, guards, status bar |
| Data grid / browser | `data-browser`, `data-grid-*`, `import-export`, `export-scope` | Grid, menus, FK editors, import/export |
| Backup | `backup`, `backup-ui`, `backup-schedule`, `backup-console`, `backup-seal` | Backup tab, schedules, encryption |
| Object Form | `object-form-*` per engine | DDL lifecycle + edit-table serial chains |
| Boards / dashboards | `boards-sidebar`, `dashboard-share`, `dashboard-subscriptions`, `dashboard-sharing` | Dashboards, share links, webhooks |
| Database diagram | `shared/database-diagram` | ERD, export |
| AI chat / agent | `ai-chat-*`, `ai-agent-*`, `ai-setup`, `ai-provider-*`, `shared/ai-*` | Panel, composer, agent, workstation (mocked LLM) |
| Settings / MCP | `settings-theme`, `mcp-panel`, `account-settings`, `notification-*` | Theme, MCP, notifications |
| Redis / Mongo | `tests/redis/*`, `tests/mongo/*` | NoSQL capabilities (tagged `@cap` / `@tool`) |
| Browse and Server tools | `tests/mongo/mongo.spec.ts`, `tests/{mongo,pg,redis}/server.spec.ts` | Typed MongoDB inline filters, toolbar Filters and Sorts, shared Server grids, native activity controls, and SQL Explain |
| MongoDB object forms and Server group | `mongo/{object-form,indexes,schema,server}.spec.ts`, `pg/server.spec.ts` | Create and drop database, create collection, create and drop user through the shared object tab; Edit collection indexes and validation; read-only Server pages from the tree; status card from the status bar |
| MongoDB collection drop and Safe Mode | `mongo/{transfer,editor,safe-mode}.spec.ts` | Direct explorer drop with confirmation and refresh, Silent Mode execution, Alert cancellation preserving results, password and production gates |
| MongoDB document text and explorer menus | `mongo/{doc-tree,transfer}.spec.ts` | Bundled Arabic and Persian font, mixed-direction edits, copy database and collection names, and inline rename with cancellation and collision checks |
| Redis destructive command cancellation | `redis/redis.spec.ts` | Terminal confirmation preserves the key and prior output when canceled |
| Mobile / perf | `mobile-*`, `perf-*` | Phone shell, baselines |

| Feature                  | Spec                                          | Flow                                                    |
| ------------------------ | --------------------------------------------- | ------------------------------------------------------- |
| Harness smoke            | `shared/harness-smoke.spec.ts`                | ephemeral API + FE reachable (no sample DB); CORS allows Tauri Windows origin |
| Auth Gateway local (M1)  | `shared/auth-local.spec.ts`                   | `npm run test:auth` / `E2E_LOCAL_AUTH=1`: login, must_change gate (no current password), member, logout, MCP mgmt, disable revoke, MCP token ends with the account or permission |
| Security account password | `shared/auth-security-settings.spec.ts`      | `npm run test:auth`: change login password from Settings → Security |
| TOTP 2FA                 | `shared/auth-totp.spec.ts`                    | `npm run test:auth`: enable TOTP, login with OTP, admin disable 2FA |
| Administration users     | `shared/auth-admin-users.spec.ts`             | `npm run test:auth`: user list with search, create member → user page: permission switches (back-to-back), 2FA state, reset password dialog (Enter submit), disable; share a connection (own ones not offered), settings search opens the shares tab, revoke |
| Shared connections       | `shared/auth-shared-connections.spec.ts`      | `npm run test:auth`: two users share catalog (sqlite) + admin shares tab; member sees the connection in the same list (no Personal/Shared groups); member sees AI settings but not Administration; per-user AI providers; password vault modes when sample Postgres is reachable; per-user saved/history/chats + instance-admin APIs; theme persist scoped by user  · collection grants, per-user overrides and denial |
| Crash screen             | `shared/crash-screen.spec.ts`                 | render crash UI; Reload clears local persist, keeps connections |
| Onboarding               | `shared/onboarding.spec.ts`                   | SQL and NoSQL logos load on welcome; skip/connect account, privacy, theme, reopen tour |
| Connections              | `shared\|mysql\|sqlite/connections.spec.ts`   | create/edit/dup/reorder/refresh/menu/ping via shared suite |
| MariaDB alias            | `mysql/mariadb-alias.spec.ts`                 | type=mariadb against MySQL sample: create + tree           |
| Safe Mode                | `shared\|mysql\|sqlite/safe-mode.spec.ts`     | menu + app password setup/gates; SQL/grid/tree writes re-prompt; header lock stays on until Silent |
| Query status bar         | `pg\|mysql\|sqlite/query-statusbar.spec.ts`   | discard/add/remove/refresh + pagination + edit gate ×3  |
| Query guards             | `pg\|mysql\|sqlite/query-guards.spec.ts`      | cancel Stop + raw SELECT page size / user LIMIT ×3      |
| Data grid context menus  | `pg\|mysql\|sqlite/data-grid-context-menus.spec.ts` | empty/cell/header/Safe Mode menus ×3              |
| Query CRUD               | `pg/query-crud.spec.ts`                       | split: select / inline edit / discard+remove / SQL update+delete / JOIN |
| Query CRUD MySQL         | `mysql/query-crud-mysql.spec.ts`              | same split + JOIN + editor `USE` database               |
| Query CRUD SQLite        | `sqlite/query-crud-sqlite.spec.ts`            | same split + JOIN                                       |
| Query format             | `shared/query-format.spec.ts`                 | Beautify / format messy SQL                              |
| SQL editor typing        | `sqlite/editor-typing.spec.ts`                 | Text and undo per tab, fast typing, suggestions while the catalog loads, alias columns, no false warnings |
| Query error place        | `{pg,mysql,sqlite,mssql,clickhouse}/query-error.spec.ts` | A failed run underlines the refused words, hover and jump, follows edits, selection runs, refresh repeats what ran |
| Editor metadata          | `{pg,mysql,sqlite,mssql,clickhouse}/editor-metadata.spec.ts` | Hover on tables and columns (type, keys, comments, read once), types in suggestions, JOIN conditions from foreign keys |
| Live check               | `{pg,mysql,sqlite,mssql,clickhouse}/live-check.spec.ts` | The database marks a wrong name before a run; INSERT/UPDATE/DELETE/DROP that are only typed change nothing; off by setting, on production, in a transaction |
| Query plan               | `{pg,mysql,sqlite,mssql,clickhouse}/query-plan.spec.ts` | Explain draws the plan of the statement at the cursor without running it; steps and raw views; measured plan; missing-index draft in a new tab; confirm before measuring on production; tips to dismiss or ask AI about |
| SQL scripts              | `{pg,mysql,sqlite,mssql,clickhouse}/sql-scripts.spec.ts` | Scripts are cut into statements the way the engine reads them: escaped quotes, comments, T-SQL variables |
| Editor linter            | `sqlite/editor-linter.spec.ts`                 | Every rule with its correction, all statements checked, valid SQL stays clean, no marks on a name being typed |
| SQL editor context       | `shared/editor-context.spec.ts`               | PG/MySQL/SQLite: select visibility + autofill           |
| Data browser             | `pg\|mysql\|sqlite/data-browser.spec.ts`      | filter/sort/page/columns/inline/preview + inline conditions (1=1 all rows, OR, parentheses, IN/AND, BETWEEN, unfinished hint) with suggestions and Enter + missing-column driver error + grid-save driver error + in-flight submit lock + Ctrl+A stays in preview |
| Import / Export          | `pg\|mysql\|sqlite/import-export.spec.ts`     | CSV/JSON/SQL export+import, round-trip, continue-on-error |
| Database round trip      | `pg\|mysql\|sqlite/database-roundtrip.spec.ts` | whole-database SQL dump and CSV zip import into an empty database; parent/child row counts match; skip/map zip files; statement-level SQL errors; export estimate |
| Database import wizard   | `sqlite/database-import-wizard.spec.ts`       | tree Import on the SQLite connection: zip table mapping, skip a file, review estimate |
| Streaming import         | `sqlite/import-stream.spec.ts`                | 1M-row CSV preview estimate, import, and export complete |
| Export scopes            | `pg\|mysql\|sqlite/export-scope.spec.ts`      | tables/schema/database export, FK-ordered schema dump, zip bundle, 150-row (uncapped) export, invalid combinations |
| DB terminal              | `shared/db-terminal.spec.ts`, `mongo/server.spec.ts` | cursor keys, Home/End/Delete, wrapped lines, history recall, Tab completion (SQL keywords, tables, columns; MongoDB collections, methods, fields), syntax colors |
| Tree cache | `mssql/host-sql.spec.ts`, `clickhouse/host-sql.spec.ts` | Sibling expansion preserves cached tables until an explicit root refresh |
| Backup / Restore         | `pg\|mysql\|sqlite/backup.spec.ts`            | backup history + checksum + download, typed-confirm and name validation, upload scan, tool manager API; PostgreSQL/MySQL overwrite with row comparison and seeded restore drill, PostgreSQL rollback and newer `pg_dump` header on an older server; SQLite round trip, safety backup, Safe Mode block |
| Backup tab (UI)          | `pg\|mysql\|sqlite/backup-ui.spec.ts`         | connection menu → Backup page: progress, history with restore and delete, tools section, typed-name restore confirm, cancel queues nothing, database node opens the tab on that database |
| Backup schedules         | `pg\|mysql\|sqlite/backup-schedule.spec.ts`   | create/validate, run now, retention keeps newest N, pause/edit, delete keeps backups |
| Backup schedules (UI)    | `pg\|mysql\|sqlite/backup-console.spec.ts`    | header → Backup tab → Schedules: 5-step job wizard, run now, last result, per-job runs, pause/delete |
| Backup encryption/verify | `pg\|mysql\|sqlite/backup-seal.spec.ts`        | gzip + AES-GCM schedule run, verify (checksum / contents / wrong passphrase), restore needs passphrase, SQLite round trip |
| Export SavePath          | `shared/export-savepath.spec.ts`                | web export API rejects `..` and absolute savePath → 400 |
| Job cancel / failure     | `shared/job-cancel.spec.ts`                   | cancel running export → `canceled`; bad query → `failed` + error |
| Object Form multi-col FK | `*/object-form-multi-column-fk.spec.ts`       | Add composite FK on edit ×3 |
| Connection SSH tunnel    | `pg/connection-ssh.spec.ts`, `mysql/connection-ssh.spec.ts` | password/key/jump auth via sample-sshd, host-key mismatch, secrets not returned |
| Connection SSL           | `pg/connection-ssl.spec.ts`                   | SSL tab UI + Require on sample-pgsql-ssl + bad CA fail  |
| Connection URI import    | `pg/connection-uri.spec.ts`                   | Paste URI → fields/SSL; save strips password; connect   |
| Data grid typed cells    | `shared/data-grid-typed-cells.spec.ts`        | MySQL+PG; SQLite n/a (no typed editors yet)             |
| Grid time zone           | `pg/grid-time-zone.spec.ts`                   | datetimes that carry an offset paint in UTC / Asia/Tehran; editing keeps the stored value |
| Data grid FK autocomplete| `shared/data-grid-fk-autocomplete.spec.ts`    | PG+MySQL+SQLite single-col pick/paste; SQLite composite fill; NOT NULL hides NULL |
| Saved / history          | `shared/saved-history.spec.ts`                | history, save, run, copy on PG + MySQL                  |
| Command palette          | `sqlite/command-palette.spec.ts`              | Alt+K open/toggle/Escape, filter + empty state, arrows + Enter, New editor, Open settings, object search opens data tab |
| Mobile tab switcher      | `sqlite/mobile-tab-switcher.spec.ts`          | phone shell: tabs sheet lists tabs = badge, select closes sheet, close another tab |
| Settings / theme         | `shared/settings-theme.spec.ts`               | theme persistence, settings tab + mode icon, search, Security password   |

| Keyboard shortcuts       | `shared/keyboard-shortcuts.spec.ts`           | cheatsheet groups/filter, Alt+/ open, grid Save/Refresh tooltips |
| Workspace dirty tab      | `shared/workspace-dirty-tab.spec.ts`          | dirty Cancel / Yes / clean close                        |
| Workspace tab reorder    | `shared/workspace-tab-reorder.spec.ts`        | drag query tabs; drag Settings before query tab         |
| Workspace split view     | `shared/split-view.spec.ts`                   | split right / move back / reload persistence            |
| AI chat panel            | `shared/ai-chat-panel.spec.ts`                | In-place setup then composer (no LLM)                   |
| AI in-place setup        | `shared/ai-setup.spec.ts`                     | Query AI switch opens setup popover; save makes ready   |
| AI chat cancel           | `shared/ai-chat-cancel.spec.ts`               | Abort in-flight stream/fallback via cancel control        |
| AI provider settings     | `sqlite/ai-provider-settings.spec.ts`         | form validation; OpenAI saves without a key; chat vs autocomplete model; footer picker leaves autocomplete alone |
| AI provider models API   | `sqlite/ai-provider-models.spec.ts`           | list/test connection; Ollama and OpenAI activate without a key; Gemini still needs one |
| AI chat context          | `sqlite/ai-chat-context.spec.ts`              | @ mention inserts a chip in the typed text; follow/pin; history restore; @ connection switches and drops stale table chips |
| AI chat composer         | `sqlite/ai-chat-composer.spec.ts`             | shortcuts, fences, table actions; Persian dir=auto; each user prompt stays pinned over its answer; right-click Copy/Paste/Cut/Select all; edit turns it into a second composer; SQL fence dir=ltr; Shift+Enter keeps the next line at the left edge of the full-width composer |
| Tab query migration      | `shared/tab-query-persistence-migration.spec.ts` | localStorage `dbo_tab_queries` → editor + key removed |
| AI guardrails            | `sqlite/ai-guardrails.spec.ts`                | a write hidden in a read is refused; apply runs once and only on the reviewed version; regenerate keeps one question; older messages load; text kept as written; Stop keeps the text; images hidden; an empty provider answer is an error |
| MCP panel                | `shared/mcp-panel.spec.ts`                    | Settings AI → MCP controls + enable toggle (no LLM)     |
| Object Form PG lifecycle | `pg/object-form-postgres-lifecycle.spec.ts`   | serial: connect → DB → tables → FK → view → edit → drop |
| Object Form PG edit      | `pg/object-form-postgres-edit-table.spec.ts`  | serial deep column/FK drop+re-add+rename / varchar length / key edits    |
| Object Form PG schema    | `pg/object-form-postgres-schema-matview.spec.ts` | serial schema, matview, rename, drop schema          |
| Object Form PG indexes/checks | `pg/object-form-postgres-indexes-checks.spec.ts` | serial: index create/method change/drop + check add/edit/drop, each reloaded from the catalog |
| Object Form PG routines/triggers | `pg/object-form-postgres-routines-triggers.spec.ts` | serial: trigger function create/edit/drop, table trigger round-trip, procedure create/drop |
| Object Form PG sequences/types | `pg/object-form-postgres-sequences-types.spec.ts` | serial: standalone + table-owned sequences, enum create/append/use on column, double-click opens edit |
| Object Form PG safe mode | `pg/object-form-postgres-safe-mode.spec.ts` | every new object action is classified: blocked in Alert Mode 2 with the right reason (destructive vs DDL), plus an unclassified control |
| Object Form PG matview edit | `pg/object-form-postgres-matview-edit.spec.ts` | serial: matview comment edit, query edit (drop+recreate), refresh with/without data, drop |
| Object Form MySQL        | `mysql/object-form-mysql-lifecycle.spec.ts`   | serial: connect → DB → tables → FK → view → edit → drop |
| Object Form MySQL edit   | `mysql/object-form-mysql-edit-table.spec.ts`  | serial ENGINE/AI, CHANGE length, index drop+recreate / keys     |
| Object Form MySQL triggers/routines | `mysql/object-form-mysql-triggers-routines.spec.ts` | serial: table trigger add/edit/drop, function and procedure create/edit/drop |
| Object Form SQLite       | `sqlite/object-form-sqlite-lifecycle.spec.ts` | serial: connect → tables → FK → view → edit → drop      |
| Object Form SQLite edit  | `sqlite/object-form-sqlite-edit-table.spec.ts`| serial FK edit / column rename copy / keys    |
| Object Form SQLite STRICT | `sqlite/object-form-sqlite-table-options.spec.ts` | STRICT + WITHOUT ROWID create                        |
| Object Form generated col | `pg|sqlite/object-form-generated-column.spec.ts` | Add generated column on edit (STORED / VIRTUAL)     |
| Report builder | `sqlite/report-builder.spec.ts`, `sqlite/ai-report-chart.spec.ts` | SQL drafts, chart/table toggle, multiple series, sorting and currency. The sidebar suite covers new drafts and JSON round trips. |
| Dashboard filters | `sqlite/boards-sidebar.spec.ts`, `sqlite/dashboard-share.spec.ts` | Map one value to different report parameters, retain unmapped defaults, transfer targets through duplication and JSON, and enforce public link settings. |
| Relative dates and field selections | `*/report-filters.spec.ts`, `sqlite/boards-sidebar.spec.ts`, `sqlite/dashboard-share.spec.ts` | Bind multiple values and date ranges across five engines and restore applied values from dashboard and share URLs. |
| Dashboard layout | `sqlite/dashboard-layout.spec.ts`, `sqlite/ai-boards.spec.ts`, `sqlite/chart-types.spec.ts`, `sqlite/boards-sidebar.spec.ts` | Move and resize cards across tabs, edit tab order and scope filters. Edit headings and notes, suppress unsafe Markdown on public links and round-trip JSON. |
| Multiple sources | `*/dashboard-sources.spec.ts` | Pin a SQLite report alongside a report from SQLite, PostgreSQL, MySQL, SQL Server or ClickHouse and verify the filter values and execution use the selected source |
| Collections | `sqlite/collections.spec.ts` | Nested folders, cycle and nonempty deletion checks, report and dashboard moves |
| Visual query builder | `*/report-builder.spec.ts` | Build a monthly aggregation with a bound filter and limit on SQLite, PostgreSQL, MySQL, SQL Server and ClickHouse. SQLite also covers views, foreign keys and reopening saved SQL. |
| Dashboard clicks | `sqlite/dashboard-clicks.spec.ts` | Configure a bar and table to filter another card, reopen saved drill-through and reject nonexistent targets. |
| Boards sidebar           | `sqlite/boards-sidebar.spec.ts`               | Boards tab: new/rename/duplicate/delete dashboard, new/save/delete report, `{{filters}}`, CSV/PNG/JSON export + import |
| Dashboard share / schedule | `sqlite/dashboard-share.spec.ts`, `sqlite/dashboard-subscriptions.spec.ts`, `*/dashboard-sharing.spec.ts` | UI share modal + API share/webhook suite (`defineDashboardSharingTests`)  · authorized public field values, signed embeds (framed only by `APP_EMBED_ORIGINS` sites), PNG attachments and webhook snapshots, report alert history and cooldown |
| Background jobs | `*/background-jobs.spec.ts`, `sqlite/background-queries.spec.ts` | Slow query → job, cancel, export isolation |
| Database diagram (ERD)   | `shared/database-diagram.spec.ts`             | PG/MySQL/SQLite: open ERD, FK edges, related highlight, PNG export, Source DBML |

**Accepted out of automated e2e:** AI send/stream with real providers; Tauri/desktop native dialogs (manual release checklist).


## Directory layout

```
e2e/
├── fixtures/     # configs, scenario tables, unique names
├── helpers/      # lifecycle flows + safeCleanup
├── pages/        # Page Object Model
├── scripts/      # start-stack / run-e2e
├── tests/
│   ├── shared/   # UI chrome + multi-engine once (runs with postgres project)
│   ├── pg/       # PostgreSQL DB-critical
│   ├── mysql/    # MySQL DB-critical
│   └── sqlite/   # SQLite DB-critical
├── utils/        # global.setup (resets ephemeral app DB only)
└── playwright.config.ts
```

## Isolation notes

- `POST /api/config/reset` runs in `global.setup` against the **ephemeral** API only.
- Specs use `uniqueTestSuffix` and `withConnectionCleanup` so failed tests still remove connection rows.
- Object Form lifecycle specs use `test.describe.configure({ mode: "serial" })` so each phase is a trackable test; `afterAll` still attempts full object cleanup on failure.
- PG/MySQL still use shared `sample-*` containers with unique object names (dedicated e2e DB compose is a follow-up).
- MySQL publish in `docker-compose.dev.yml` is `43306:3306`.

## Troubleshooting

| Symptom                         | Likely cause                                                    |
| ------------------------------- | --------------------------------------------------------------- |
| `PLAYWRIGHT_API_URL is not set` | Ran `playwright test` directly; use `npm test`                  |
| Connection refused to PG/MySQL  | Sample containers not up, or wrong host/port in `.env`          |
| SQLite object-form fails        | Backend cannot write `/tmp/dbo-e2e-*.db`                        |
| Stale Monaco / backdrop errors  | Workspace tabs left open — helpers call `closeAllWorkspaceTabs` |
| View query empty in preview     | `fillGeneralQueryField` must use Zustand store hook (DEV)       |
| `test:ui` only lists postgres   | Playwright UI Mode checks the first project by default. Use `npm run test:ui` (single `e2e` project). To filter one engine: `npm run test:ui:mysql` (or `:pg` / `:sqlite`). |

Restart is not required for Go changes when using `go run` per e2e start; each run compiles fresh.
