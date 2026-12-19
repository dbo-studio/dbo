# Repository Guidelines

## Project Structure & Module Organization
- Core app code lives in `src/` (React + TypeScript).
- Static files are in `public/`; root HTML entry is `index.html`.
- End-to-end tests live in the top-level `../e2e/` package (not under `frontend/`).
- Tooling/config files are at repo root (`vite.config.ts`, `eslint.config.mts`, `tsconfig*.json`, `.prettierrc`).
- Keep feature code grouped by domain inside `src/` and prefer local component/state/hooks colocation.

## Build, Test, and Development Commands
- `npm run dev`: starts Vite dev server with local API URL (`http://localhost:8080/api`).
- `npm run build`: type-checks (`tsc --noEmit`) then creates a production build.
- `npm run preview`: serves the built app locally for smoke checks.
- `npm run lint` / `npm run lint:fix`: run ESLint on `src/` (check/fix).
- `npm run format`: formats `src/` with Prettier.
- `npm --prefix ../e2e test`: runs Playwright via the top-level `e2e/` package (ephemeral API + Vite).

## Coding Style & Naming Conventions
- Use TypeScript for all new application code.
- Follow Prettier defaults (configured in `.prettierrc`): 2-space indentation, consistent quotes/line-wrap via formatter.
- Follow ESLint rules in `eslint.config.mts`; run lint before opening a PR.
- Naming: `PascalCase` for React components, `camelCase` for variables/functions, `UPPER_SNAKE_CASE` for true constants.
- Keep files focused; prefer small reusable components and hooks over large monoliths.

## Testing Guidelines
- **E2E only** — do not add Vitest/Jest/`node:test` (or any unit/component tests) under `frontend/`.
- **Every user-visible feature ships as a scenario** in `../e2e/tests/` (example: `connections.spec.ts`, `ai-chat-composer.spec.ts`). The feature matrix in `../e2e/README.md` is the checklist: if there is no row, the feature is not covered.
- Prefer one assertable outcome per `test()`; describe the QA script with `test.step` (see `../.agents/rules/e2e-qa.md`).
- Add or update specs when UI/behavior changes, then update the matrix row (or add one).
- Before submitting, run at least `cd e2e && npm test -- tests/<affected>.spec.ts`.
- Follow `.agents/rules/e2e-qa.md` and the `e2e-playwright` skill when writing or fixing e2e.
- See [`../e2e/README.md`](../e2e/README.md) for isolation and run details.

## Commit & Pull Request Guidelines
- Current history mostly follows lowercase, imperative messages with optional Conventional Commit prefixes (`fix:`, `feat:`, `style:`).
- Prefer `type: short description` for new commits (example: `fix: handle null response payload`).
- Keep each commit focused; separate feature work, styling updates, and test changes when possible.
- PRs should include: clear summary, what changed, how it was tested (`npm run lint`, `npm --prefix ../e2e test`), and screenshots/GIFs for UI changes.
- Link related issue/ticket IDs when available and call out any env/config updates.

## Security & Configuration Tips
- Do not commit secrets; use environment variables for runtime config.
- Validate API URL assumptions when running locally (`VITE_PUBLIC_SERVER_URL`).
- Review dependency updates carefully for frontend/runtime impact.

## Architecture & layering

Import direction (enforced by ESLint `no-restricted-imports`):

| Layer | Path | May import |
|-------|------|------------|
| `base` | `src/components/base/` | `core`, `hooks`, `api`, MUI — **not** `common` |
| `common` | `src/components/common/` | `base`, `core`, `hooks`, `store`, `api` |
| `layout` | `src/components/layout/` | `base`, `common`, `hooks`, `store`, `api` |
| `routes` | `src/routes/` | `base`, `common`, `hooks`, `store`, `api`, `core` — **not** other `routes` or `layout` internals |
| `store` | `src/store/` | `core`, `api`, other stores sparingly |

New UI: primitives → `base/`; product composites → `common/`; page wiring → `routes/` only.

### Zustand persist rules

| Store | Persisted fields | Notes |
|-------|------------------|-------|
| `tabStore` | `tabs`, `selectedTabId` | Query text lives in IndexedDB (`tabQueries`), not localStorage. Persist key is `tabs` (desktop) or `dbo:{userId}:tabs` (web local auth). |
| `settingStore` | `theme`, `editor`, `general`, `setup`, `editorContextByConnection`, `ui.sidebar` only | Same key pattern: `settings` / `dbo:{userId}:settings`. Skip hydration until `applyUserWorkspaceScope`. |
| `treeStore` | partial tree UI state | Use `partialize`; see store for fields. Key: `tree` / `dbo:{userId}:tree`. |
| `connectionStore` | `connectionOrder` | Key: `connections` / `dbo:{userId}:connections`. |

On web login/logout/401, `applyUserWorkspaceScope` switches persist names, IndexedDB (`table-data-db` vs `table-data-db:{userId}`), and diagram layout keys. Unscoped keys migrate once to the first logged-in user.

Tab SQL: `indexedDBService` hydrates from legacy `localStorage` key `dbo_tab_queries` once (unscoped DB only), then writes IndexedDB and deletes the key.

### Where a new panel goes

Ask: "is it a list I pick from, or a page I work in?"

- **List (browser)** — one entry in `explorerViews` in `layout/MainContainer/ExplorerContainer.tsx` (Items, Queries, History, Boards). Give it an icon: labels collapse to icons when the sidebar is narrow. Add a mobile `pushedScreens` entry only if what it opens works on mobile.
- **Area** — a place in the app: an entry in `layout/ActivityBar` (icons only) whose list fills the left sidebar, with its detail opening in the centre. Add it to `ActivityBar`, to `ExplorerArea` (`store/explorerArea`) and to the switch in `layout/MainContainer/ExplorerContainer` (Explorer, Boards, Backup). Never add a header icon for a feature.
- **Page (tool)** — its own `TabMode`, rendered by `PanelItem`, reached from its area's sidebar list (see `BackupSidebar`); the page has no navigation of its own. A global page (Backup, Settings) is exempt from per-connection tab filtering (`isGlobalTab`).
- **Connection** is the explorer's scope, not an area: it is chosen in `layout/ConnectionSwitcher` at the top of the explorer sidebar. The header holds context (connection, SQL editor) and global state (notifications, settings, panel toggles). The command palette (`CommandPalette`, add commands in `useCommands`) opens from its shortcut. `layout/StatusBar` has three zones: connection (left), active tab info (centre) and app state (right: jobs, backups, MCP, unread). Backup pages are built from `SettingGroup`/`SettingRow` rows (`BackupPanel/FormRow`), never rounded cards.
- Never inject app-DB items (dashboards, reports, …) into the driver tree.

### Design system

- Look and feel lives in `src/core/theme` (palette, typography, overrides, `mobileDensity.ts`). Screens consume it; they do not restyle it.
- Colors: `theme.palette.*` / `alpha()` only. Selected or active emphasis is `primary.main`; body text is `text.primary`, muted is `text.secondary`, pink is `text.accent`.
- Text: sentence case everywhere (the theme sets `button.textTransform: 'none'`). Use typography variants, not literal `fontSize`.
- Buttons: contained = primary action, outlined = secondary, text = tertiary (e.g. Cancel). Destructive actions use `color='error'`. There is one control height, `variables.control` (24px); phone density lifts it for touch.
- Dialogs: base `Modal` with actions in its `footer` prop (pinned under a scrollable body, right-aligned); Cancel/Close as text, the primary action `contained` last. Tab toolbars (dashboard, report, like the SQL editor's): base `ToolbarStyled` with context controls left, `IconButton`s with tooltips right. Never put the primary/close buttons inside `children`. `ModalFooter spread` only for forms that already embed it. Empty screens: base `EmptyState` with an `action`.
- ESLint errors on hex/rgb/hsl literals and literal `fontSize` outside `core/theme`. Type sizes come from `variables.fontSize` (xxs…xxxl) when no typography variant fits.

### Size budget

- Split large `*.styled.ts` by region (see `DataGridTable.styled.ts` / `DataGridControls.styled.ts`).
- Prefer `*.styled.ts` over long repeated `sx` blocks (~15+ lines or reused twice).
- Stores > ~200 lines: compose Zustand slices (`formObject`, `dataStore`, `aiStore` pattern).

### Dead code

Run `npm run knip` (warn-only) periodically; delete confirmed unused exports before they accumulate.

### Component structure

Follow the [frontend component rules](../.agents/rules/frontend-components.md) when working on TypeScript under `frontend/src/`.

Product UI under `src/components/common/`: one React component per file and folder, styles in `*.styled.ts`, heavy logic in hooks.

**Documented exceptions in `src/components/base/`:** tightly coupled compound primitives may stay in one file when splitting would only add re-export noise — `NavRail` (list + item), `VirtualList` (list + virtualized wrapper), `Grid` (grid + grid item). New features in `common/` or `routes/` should not rely on this exception.


## UI Baseline (design contract)

Direction: minimal, flat, neutral (VSCode / Zed feel). One accent color; status colors only for status. Tokens live in `src/core/theme/variables.ts`; palette in `src/core/theme/palettes/dbo.ts`.

- **Prefer MUI + theme over new components.** Restyle via `core/theme/overrides/`, not a new wrapper in `base/`. Add a `base/` component only for behavior MUI lacks.
- **Control size** — one height for Button, IconButton, Input, Select, Chip: `variables.control` (24px), everywhere (forms, dialogs, toolbars, grids). No `size` prop on those (ESLint forbids it), no hardcoded control heights.
- **Icons** — `CustomIcon` `size`: `xs` 12, `s` 16 (default), `m` 20, `l` 28.
- **Radius** — `small` 4, `medium` 5 (controls), `large` 12 (modals, menus, toasts). Motion and font-size tokens are in `variables.ts` too.
- **Color** — never hardcode hex in components; use `theme.palette.*`. Toasts use `base/Toaster`.
