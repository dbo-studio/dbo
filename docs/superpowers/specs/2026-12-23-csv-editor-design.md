# CSV editor design

Date: 2026-12-23

## Goal

Open, view, edit, create, and save CSV files as document tabs. A CSV is a file the user works on in a table. It is not a database connection and never appears in the connection list.

The first real load target is an ~80 MB file. The UI must stay responsive: stream the file in, page rows, and stream the file out on save.

## User decisions

- Save behaves like a spreadsheet: Save writes the original file; a new file uses Save As.
- Desktop and web both get the feature. Web uses the File System Access API when the browser allows writing the same file; otherwise Save falls back to download.
- Editing includes cell changes, add/delete rows, add/delete/rename columns, sort, filter, delimiter detection with a manual override, and creating an empty CSV from the menu.
- Importing a CSV tab into a database table is out of scope.
- Large files stay fully editable. Only the current page is rendered. Save streams.
- Internal engine: a hidden temporary SQLite database per open CSV, reusing existing table paging, sort, filter, and row edit. The SQLite file is not a saved connection.

## Architecture

Each open CSV is a **session**:

1. Backend creates a temp SQLite file under the app data directory.
2. Backend streams the CSV into one table in that file (`pkg/csv.Stream` plus batched inserts).
3. The frontend opens a global `TabMode.Csv` tab keyed by `sessionId`.
4. The table UI asks the session for pages, using the same sort/filter/pagination shapes as a data tab.
5. Edits write to the SQLite table and mark the session dirty.
6. Save streams `SELECT` rows back to CSV.
7. Closing the tab deletes the session and the temp SQLite file.

The session is **not** a row in the connections table, **not** registered in the connection switcher, and **not** bound to `currentConnectionId`. CSV tabs are global, like Settings and Backup: they stay visible with no database connection selected.

Desktop may pass a local path so the backend reads the file directly. Web uploads the file (chunked if needed). Path open is allowed only for the desktop client. The web API rejects filesystem paths.

SQLite is an implementation detail behind CSV session endpoints. The data-tab route stays tied to a real connection.

```
Open CSV (menu / drag / OS / web picker)
  → create session + temp SQLite
  → stream import
  → Csv tab + DataGrid page
  → edits hit SQLite
  → Save streams CSV to disk / download
  → close tab drops session
```

## Opening and saving

### Open

| Surface | Behavior |
|---------|----------|
| Desktop File menu | **Open…** accepts `.sql` and `.csv`. **New CSV** creates an empty file session. |
| Desktop drag onto the window | `.csv` opens a CSV tab. Existing `.sql` and SQLite drop behavior stays. |
| OS Open with / double-click | App registers `.csv`. Launch and second-instance handoff open a CSV tab. |
| Web | File picker and window drop. No OS association. |
| No connection selected | CSV still opens. |

Re-opening the same desktop path focuses the existing tab.

### New CSV

Creates a session with one default column (`column_1`) and zero data rows. The tab title is `Untitled.csv` until Save As.

### Delimiter

On open, detect comma, semicolon, or tab from the first chunk. The tab toolbar shows the delimiter and lets the user change it. Changing delimiter re-imports the original source into the same session and clears unsaved edits after confirmation.

First row is the header. UTF-8 is assumed; a leading BOM is stripped.

### Save

- **Save**: write the current table to the original file (desktop path, or web file handle).
- **Save As**: pick a new path/name, then that file becomes the tab’s file.
- Desktop writes through the backend to the chosen path.
- Web: `showSaveFilePicker` / existing handle `createWritable` when available; persist the handle in IndexedDB for that tab when the browser allows. If the API is missing or permission is denied, download the file. A successful download clears dirty. The tab then has no writable handle, so the next Save uses Save As or download again.
- Dirty tabs show a marker. Closing a dirty tab asks Save / Discard / Cancel.
- Successful Save clears dirty.

## Editing

The CSV tab reuses `DataGrid` (virtualized rows) and the data-tab pagination, sort, and filter controls.

- Page size matches data tabs (default 100).
- Cell edit, add row, delete row use the session, not a user connection.
- Add column, delete column, rename column run `ALTER TABLE` on the session database.
- Sort and filter run as SQL on the session table, then return one page.
- Search in the grid applies to the loaded page. Full-file find can come later.
- Column types are text. CSV has no schema.

The explorer tree does not list CSV sessions.

## Large files and errors

### Large files

- Import is streaming. The frontend never holds the full 80 MB as row objects.
- While importing, the tab shows progress and stays cancellable.
- After import, only one page is in memory on the frontend.
- Save streams from SQLite to the output writer.
- Target: open and scroll an ~80 MB CSV without freezing the window.

### Errors

- Unreadable or invalid CSV: toast with the parser message and leave no tab open.
- Empty file: open as a new empty sheet with `column_1`.
- Save failure: keep dirty, show the error.
- Missing original file on Save: fall through to Save As.
- App restart: temp SQLite files from previous sessions are deleted on startup. CSV tabs are not restored. Unsaved edits do not survive restart. The user opens the file again.

## API (session, not connection)

All routes live under `/api/csv` and follow handler → service. DTOs validate. Services return `apperror` wrappers.

- `POST /api/csv/sessions` — open from upload (web) or `{ path }` (desktop only)
- `POST /api/csv/sessions/blank` — new empty CSV
- `GET /api/csv/sessions/:id` — name, path, delimiter, dirty, row count, columns
- `POST /api/csv/sessions/:id/data` — page + sorts + filters
- `PATCH /api/csv/sessions/:id/rows` — insert/update/delete rows
- `POST /api/csv/sessions/:id/columns` — add/rename/delete columns
- `POST /api/csv/sessions/:id/delimiter` — re-import with a new delimiter
- `GET /api/csv/sessions/:id/export` — stream CSV for Save / download
- `POST /api/csv/sessions/:id/save` — desktop write to path
- `DELETE /api/csv/sessions/:id` — drop session

## Testing

Playwright only. Add `e2e/tests/shared/csv-editor.spec.ts` and a matrix row in `e2e/README.md`.

Scenarios:

1. Open a CSV from the web picker (and drop if the harness can), see headers and first page.
2. Edit a cell, add a row, add/rename/delete a column, Save/download, open the result and see the changes.
3. New CSV from the menu/command, edit, Save As/download.
4. Change delimiter and see columns re-parse.
5. Sort and filter change the visible page.
6. Close a dirty tab and cancel; tab stays.
7. Open with no connection selected.
8. A generated multi-megabyte CSV opens, pages, and edits one cell without the page becoming unresponsive. An 80 MB file is a manual desktop check, not a CI fixture.

Desktop menu, OS association, and native Save dialogs stay documented as desktop-only in the matrix where Playwright cannot drive them. Web open/edit/save-download is fully automated.

## Out of scope

- Creating a connection from a CSV
- Importing the open CSV into a user database
- Excel `.xlsx`
- Multiple tables in one CSV
- Full-file client-side search
- Persisting unsaved CSV edits across restart
