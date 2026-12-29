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
  <img src="docs/img/table_view.png" width="100%" alt="DBO Studio table view">
</p>

> [!NOTE]
> **DBO Studio 2.0** adds MongoDB and Redis, SSH tunnels, scheduled backups, dashboards and shareable reports, transactions, and a much more capable AI assistant. See [What's new in 2.0](#whats-new-in-20).

---

## Why DBO

- **Minimal by design** — a fast, focused UI that stays out of your way.
- **One tool for many engines** — PostgreSQL, MySQL, SQLite, MongoDB, Redis, SQL Server, ClickHouse and their cloud variants.
- **AI that knows your schema** — chat with your data, but keep every change reviewable.
- **Yours to run** — a desktop app, or a single Docker image on your own server. MIT licensed.

## What's new in 2.0

| Area | Highlights |
| ---- | ---------- |
| **NoSQL** | Full MongoDB editor (documents, indexes, aggregation, import/export, backup and restore) and a Redis-family key browser with an AI assistant for both |
| **Connectivity** | SSH tunnels / bastion hosts for PostgreSQL, MySQL, MongoDB and Redis; per-connection SSL; locked connections that prompt for the password inline |
| **Backups** | Scheduled backups with smart retention, retries and missed-run alerts; folder, S3 (Object Lock), SFTP and FTP destinations; restore tests into a scratch database |
| **Dashboards** | Boards of saved reports with more chart types (combo, scatter, bubble, funnel, gauge, heatmap, pivot, trend), bound report filters, share links with visit logs and email subscriptions |
| **Data editing** | Transactions, cell selection in the grid, row totals, time-zone aware datetimes, import preview with column mapping |
| **AI** | Claude-style chat composer, `@` context picker, agent mode with a reviewable change set, explain-this-failed-backup, bring your own provider or a local model |
| **More engines** | SQL Server and ClickHouse (beta), SQLite indexes / triggers / checks, MySQL keys and events |
| **Desktop** | Tray and background running, stable MCP port, first-run onboarding, account sign-in |

## Screenshots

<p align="center">
  <a href="docs/img/query_tab.png"><img src="docs/img/query_tab.png" width="49%" alt="SQL editor with results"></a>
  <a href="docs/img/db_design.png"><img src="docs/img/db_design.png" width="49%" alt="Table designer"></a>
</p>
<p align="center">
  <a href="docs/img/diagram.png"><img src="docs/img/diagram.png" width="49%" alt="ER diagram"></a>
  <a href="docs/img/mongo.png"><img src="docs/img/mongo.png" width="49%" alt="MongoDB document editor"></a>
</p>

## Features

### Explore and edit
- **Table browser** — browse, filter, sort and edit rows without writing SQL, with typed cells, foreign-key autocomplete, row totals and transactions
- **Object designer** — create and alter schemas, tables, indexes, constraints, triggers and views visually, with a DDL preview before anything runs
- **ER diagram** — see how your tables relate
- **Import / export** — CSV, JSON and SQL with a column-mapping preview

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
- **Backups** — scheduled, encrypted, retained smartly, sent to cloud storage, with notifications
- **Dashboards** — build reports and charts, arrange them on boards, share by link or subscribe by email
- **SSH tunnels & SSL** — reach private databases safely
- **Teams** — local accounts, permissions and shared connections when self-hosted

## Supported databases

| Database | Status |
| -------- | ------ |
| [PostgreSQL](https://dbo-studio.com/docs/guides/postgresql) — plus Supabase, Neon, AlloyDB, TimescaleDB, Amazon RDS / Aurora, Cloud SQL, Azure | Supported |
| [MySQL](https://dbo-studio.com/docs/guides/mysql) — plus MariaDB, Percona, Amazon RDS / Aurora, Cloud SQL, Azure | Supported |
| [SQLite](https://dbo-studio.com/docs/guides/sqlite) | Supported |
| [MongoDB](https://dbo-studio.com/docs/guides/mongodb) | Supported |
| [Redis](https://dbo-studio.com/docs/guides/redis), Valkey, KeyDB, Dragonfly | Supported |
| [SQL Server](https://dbo-studio.com/docs/guides/sql-server), [ClickHouse](https://dbo-studio.com/docs/guides/clickhouse) | Beta — browse, query, edit rows, create and alter tables (ClickHouse: mutations, engines, materialized views) |

## Quick start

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

### Docker

```bash
docker run -d \
  -p 9000:9000 \
  -v "$(pwd)/data:/backend/data" \
  ghcr.io/dbo-studio/dbo/dbo:latest
```

Open [http://localhost:9000](http://localhost:9000). For Compose, environment variables, upgrades and security, see the [deployment docs](docs/deployment/docker.md).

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
