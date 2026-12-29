<p align="center">
  <a href="https://dbo-studio.com" target="_blank">
    <img src="docs/img/logo.svg" width="96" alt="DBO Studio">
  </a>
</p>

<h1 align="center">DBO Studio</h1>

<p align="center">
  <strong>A minimal, AI-powered database GUI for SQL and NoSQL</strong>
  <br />
  Browse, design, query, back up and share your data — open source, desktop or self-hosted.
</p>

<p align="center">
  <a href="https://dbo-studio.com">Website</a> ·
  <a href="https://github.com/dbo-studio/dbo/releases">Releases</a> ·
  <a href="https://dbo-studio.com/docs">Docs</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/dbo-studio/dbo/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License"></a>
  <a href="https://github.com/dbo-studio/dbo/releases"><img src="https://img.shields.io/github/v/release/dbo-studio/dbo?include_prereleases&label=release" alt="Release"></a>
  <a href="https://github.com/dbo-studio/dbo/stargazers"><img src="https://img.shields.io/github/stars/dbo-studio/dbo?style=flat" alt="Stars"></a>
  <a href="https://github.com/dbo-studio/dbo/actions"><img src="https://img.shields.io/github/actions/workflow/status/dbo-studio/dbo/tests.yml?branch=master&label=CI" alt="CI"></a>
</p>

<p align="center">
  <img src="docs/img/demo.gif" width="100%" alt="Asking the AI agent for a schema change, reviewing the SQL it drafted, then applying it to a PostgreSQL table">
</p>

---

## Why DBO

- **The AI proposes, you approve** — the agent drafts schema changes as a reviewable change set. You see the SQL and accept or reject each step before it runs.
- **Your model, your server** — use any OpenAI-compatible provider or a local LLM, or skip AI entirely. Run DBO as a desktop app or a single Docker image.
- **SQL and NoSQL in one place** — edit PostgreSQL rows, MongoDB documents and Redis keys in the same app, instead of keeping one client per database.
- **Backups you can trust** — schedule and encrypt them, then have DBO restore a PostgreSQL, MySQL or SQLite backup into a scratch database to prove it works.
- **MIT licensed** — the whole app is in this repo.

## Screenshots

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/table_view-dark.png"><img src="docs/img/table_view.png" width="100%" alt="Browsing the orders table in the data grid"></picture>
</p>
<p align="center">
  <img src="docs/img/query_tab.png" width="49%" alt="SQL editor with results, dark theme">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/db_design-dark.png"><img src="docs/img/db_design.png" width="49%" alt="Table designer"></picture>
</p>
<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/diagram-dark.png"><img src="docs/img/diagram.png" width="49%" alt="ER diagram"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/mongo-dark.png"><img src="docs/img/mongo.png" width="49%" alt="MongoDB document editor"></picture>
</p>

## Features

### Explore and edit
- **Table browser** — browse, filter, sort and edit rows without writing SQL, with typed cells, foreign-key autocomplete, row totals and transactions
- **Object designer** — create and alter schemas, tables, indexes, constraints, triggers and views visually, with a DDL preview before anything runs
- **ER diagram** — see how your tables relate
- **Import / export** — CSV, JSON and SQL with a column-mapping preview, or a streamed import and export of a whole database

### Query
- **SQL editor** — Monaco-based, with schema-aware autocomplete, multiple tabs, history and saved queries
- **Filter and sort builders** — narrow a table visually without hand-writing SQL
- **Safe Mode** — per-connection guards that confirm or block destructive statements (`DROP`, unfiltered `UPDATE`/`DELETE`)

### AI
- **Assistant** — generate SQL, explain errors, filter with natural language and chat with your data
- **Agent with review** — proposed changes arrive as a change set you approve or reject
- **Bring your own model** — OpenAI-compatible providers or a local LLM such as llama.cpp
- **MCP server** — expose your databases to external tools such as Cursor or Claude Code via the Model Context Protocol

### Operate
- **Backups** — scheduled and encrypted, kept in a folder, S3, SFTP or FTP, with signed client tools and a restore drill that proves the backup can be restored
- **Dashboards** — build reports and charts, arrange them on boards with tabs and filters, organize them in collections, share by link or signed embed, and alert when a value crosses a threshold
- **SSH tunnels & SSL** — reach private databases safely
- **Teams** — local accounts, permissions and shared connections when self-hosted

## Supported databases

| Database | Also connects to | What you can do |
| -------- | ---------------- | --------------- |
| [PostgreSQL](https://dbo-studio.com/docs/guides/postgresql) | Supabase, Neon, TimescaleDB, AlloyDB, Amazon RDS and Aurora, Cloud SQL, Azure Database | SQL editor, data grid, table designer, ER diagram, import/export, backups |
| [MySQL](https://dbo-studio.com/docs/guides/mysql) | MariaDB, Percona, Amazon RDS and Aurora, Cloud SQL, Azure Database | Same as PostgreSQL |
| [SQLite](https://dbo-studio.com/docs/guides/sqlite) | — | Same as PostgreSQL, on a local file |
| [MongoDB](https://dbo-studio.com/docs/guides/mongodb) | — | Document editor, shell, aggregations, indexes, import/export, backups |
| [Redis](https://dbo-studio.com/docs/guides/redis) | Valkey, KeyDB, Dragonfly | Key browser and editor for strings, hashes, lists, sets and sorted sets, TTLs. Single node only, no backups |
| [SQL Server](https://dbo-studio.com/docs/guides/sql-server) (beta) | Azure SQL | SQL editor, data grid, table designer, ER diagram, import/export, backups |
| [ClickHouse](https://dbo-studio.com/docs/guides/clickhouse) (beta) | ClickHouse Cloud | SQL editor, data grid, table designer with engines and partitioning, materialized views, import/export, backups |

SSH tunnels, TLS and the AI assistant are covered in the [documentation](https://dbo-studio.com/docs).

## Quick start

### Docker

```bash
docker run -d --name dbo \
  -e APP_PORT=9000 \
  -p 127.0.0.1:9000:9000 \
  -v "$(pwd)/data:/backend/data" \
  ghcr.io/dbo-studio/dbo/dbo:latest
```

Open [http://localhost:9000](http://localhost:9000). To reach a database running on the same machine, use `host.docker.internal` as the host (on Linux, add `--add-host host.docker.internal:host-gateway` to the command).

> [!IMPORTANT]
> Login is off by default, so the command above only listens on your own machine. Before opening it to a network, set `APP_AUTH_MODE=local` and follow the [security guide](docs/deployment/security.md).

For Compose, environment variables and upgrades, see the [deployment docs](docs/deployment/docker.md).

### Desktop

Download the latest build for macOS, Windows or Linux from the [Releases](https://github.com/dbo-studio/dbo/releases) page, or visit [dbo-studio.com](https://dbo-studio.com).

On Debian/Ubuntu:

```bash
# APT
curl -fsSL https://dbo-studio.com/releases/apt/dbo-archive-keyring.gpg | sudo tee /usr/share/keyrings/dbo-archive-keyring.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/dbo-archive-keyring.gpg] https://dbo-studio.com/releases/apt stable main" | sudo tee /etc/apt/sources.list.d/dbo.list
sudo apt update
sudo apt install dbo

# Snap
sudo snap install dbo-studio
```

See [Linux packages](docs/deployment/linux-packages.md) for Snap interface notes and the release CI.

> **macOS:** if the system blocks the app ("damaged" / cannot be opened), run:
>
> ```bash
> xattr -dr com.apple.quarantine /Applications/DBO.app
> ```

## Documentation

Using DBO Studio, on [dbo-studio.com/docs](https://dbo-studio.com/docs):

| Guide | |
| ----- | - |
| [Installation](https://dbo-studio.com/docs/get-started/installation) | Desktop app or Docker |
| [Quickstart](https://dbo-studio.com/docs/get-started/quickstart) | From a fresh install to your first query |
| [SQL editor](https://dbo-studio.com/docs/guides/sql-editor) | Autocomplete, history and saved queries |
| [AI assistant](https://dbo-studio.com/docs/guides/ai-assistant) | Ask questions, fix SQL, draw charts |
| [MCP server](https://dbo-studio.com/docs/guides/mcp) | Connect Cursor, Claude Code and other AI tools |
| [Backups](https://dbo-studio.com/docs/guides/backups) | Manual and scheduled backups, restore tests |
| [Dashboards](https://dbo-studio.com/docs/guides/dashboards) | Put reports on one page and share them |

Deploying and developing, in this repository:

| Guide | |
| ----- | - |
| [Getting started](docs/development/getting-started.md) | Local web stack, sample databases, desktop dev |
| [Configuration](docs/deployment/configuration.md) | Every environment variable |
| [Docker](docs/deployment/docker.md) | Production image, volumes, upgrades |
| [Linux packages](docs/deployment/linux-packages.md) | APT repository and Snap Store install |
| [Security](docs/deployment/security.md) | Trust model, authentication, Safe Mode, secrets |
| [SSH tunnels](docs/deployment/ssh-tunnel.md) | Reaching databases through a bastion |
| [Testing](docs/development/testing.md) | Playwright e2e suite |

Full repository index: [`docs/index.md`](docs/index.md).

## Development

DBO is a monorepo:

| Package | Path | Stack |
| ------- | ---- | ----- |
| Backend | `backend/` | Go, Fiber, GORM |
| Frontend | `frontend/` | React, TypeScript, Vite, MUI |
| Desktop | `desktop/` | Tauri |
| E2E | `e2e/` | Playwright |

**Prerequisites:** Go (see `backend/go.mod`), Node.js 22.18+ on Node 22 or 24.11+, npm.

```bash
# Terminal 1 — API
cd backend && go run .

# Terminal 2 — UI (proxies to http://localhost:8080/api)
cd frontend && npm install && npm run dev

# Desktop
./docs/scripts/desktop_dev.sh
```

```bash
cd backend && go fmt ./... && golangci-lint run   # backend
cd frontend && npm run lint && npm run build      # frontend
cd e2e && npm test                                # end-to-end
```

Architecture and conventions: [`AGENTS.md`](AGENTS.md), [`backend/AGENTS.md`](backend/AGENTS.md), [`frontend/AGENTS.md`](frontend/AGENTS.md).

## Contributing

DBO Studio is free and open source under the [MIT License](LICENSE). Use it, fork it, or even offer it as a paid service.

We welcome contributions of every kind — code, docs, bug reports and design feedback.

- Follow the [Code of Conduct](code_of_conduct.md)
- Read the [Contributor Guidelines](CONTRIBUTING.md) before opening a PR
- Open an issue first for larger changes so we can align on design

## License

[MIT](LICENSE) © DBO Studio
