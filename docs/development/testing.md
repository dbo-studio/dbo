# Testing

DBO Studio uses **Playwright e2e tests only** for automated product behavior. Do not add new unit/integration tests under `backend/` or `frontend/` for user-visible features.

Full reference: [`e2e/README.md`](../../e2e/README.md).

## Architecture

Each `npm test` run boots an **ephemeral stack**:

```text
npm test
  └─ e2e/scripts/run-e2e.mjs
       ├─ start-stack.mjs
       │    ├─ go run . serve  (random APP_PORT, temp APP_DATABASE_PATH)
       │    └─ vite            (random VITE_PORT, proxies to ephemeral API)
       ├─ playwright test
       └─ teardown
```

Your daily app data (`~/Library/Application Support/dbo/…` on macOS) is never touched.

## Prerequisites

| Requirement | Setup |
| ----------- | ----- |
| Go toolchain | Builds/runs backend via `go run . serve` |
| Frontend deps | `cd frontend && npm install` |
| Sample DBs | See the [E2E prerequisites](../../e2e/README.md#prerequisites) for all six external engines. SQLite is local. |
| TLS sample (SSL tests) | `docker compose -f docker-compose.dev.yml up -d sample-pgsql-ssl` |
| Playwright browser | `cd e2e && npx playwright install chromium` |

```bash
cp e2e/.env.example e2e/.env
cd e2e && npm install
```

Default e2e `.env` targets `127.0.0.1` and compose-published ports (`45432` Postgres, `43306` MySQL, `45433` SSL Postgres). Full variable list: [Configuration](../deployment/configuration.md#e2e-e2eenv).

## Running tests

**Always** run via `npm test` (or `npm run test:*`) — never bare `npx playwright test` (requires `PLAYWRIGHT_API_URL` from the harness).

```bash
cd e2e

npm test                          # all seven engine projects
npm run test:pg                   # shared + postgres
npm run test:mysql
npm run test:sqlite
npm run test:mssql
npm run test:clickhouse
npm run test:redis
npm run test:mongo
npm run test:ui                   # Playwright UI mode (all engines)
npm test -- tests/shared/connections.spec.ts   # single spec
```

From `frontend/`, run `npm --prefix ../e2e test`.

### Host OS requirement

Playwright must run on the **real machine** (Chromium launch, port bind, Docker on `127.0.0.1`). Do not run e2e inside restricted sandboxes.

Defaults: `workers=1`, `maxFailures=1`, traces/screenshots/videos on failure. Override workers with `PLAYWRIGHT_WORKERS`.

## Directory layout

```text
e2e/
├── fixtures/     # configs, unique names
├── helpers/      # multi-step flows, safeCleanup
├── pages/        # Page Object Model
├── scripts/      # start-stack, run-e2e
├── tests/
│   ├── shared/   # cross-engine UI (runs under postgres project)
│   ├── pg/
│   ├── mysql/
│   ├── sqlite/
│   ├── mssql/
│   ├── clickhouse/
│   ├── redis/
│   └── mongo/
└── playwright.config.ts
```

## Writing tests

Follow [`.agents/rules/e2e-qa.md`](../../.agents/rules/e2e-qa.md) and the `e2e-playwright` skill:

- One user-visible flow per spec file
- `test.step()` for each meaningful action
- `getByRole` / `getByTestId` locators; web-first `expect`
- `uniqueTestSuffix` + `withConnectionCleanup` for connection-creating tests
- Update the feature matrix in `e2e/README.md` when adding coverage

## CI

`.github/workflows/tests.yml` runs on push/PR to `master`, `release`, and `dev`:

- **go-static-checks** — `go mod tidy`, `golangci-lint` on `backend/`
- **front-quality** — Prettier check on `frontend/`

Run Playwright on the host using the commands above. Run `npm run check:coverage` from `e2e/` to check the [coverage matrix](../../e2e/coverage/capabilities.mjs). When `CI` is set, Playwright allows one retry and fails the run on flaky tests.

## Troubleshooting

| Symptom | Likely cause |
| ------- | ------------ |
| `PLAYWRIGHT_API_URL is not set` | Ran `playwright test` directly — use `npm test` |
| Connection refused to PG/MySQL | Sample containers down or wrong ports in `e2e/.env` |
| Stale Monaco / backdrop errors | Workspace tabs left open — use `closeAllWorkspaceTabs` helpers |
