import type { Page } from "@playwright/test";

// Exercise the real editor and workspace. Only Tauri's native IPC boundary is replaced.
type MockFile = {
  text: string;
  mtimeMs: number;
  readOnly?: boolean;
  encoding?: string;
  eol?: string;
  detected?: string;
  /** Reading it fails with this code. */
  error?: string;
};
type Desktop = {
  action: (id: string) => void;
  selected: string[];
  files: Record<string, MockFile>;
  recent: { path: string; pinned: boolean }[];
  /** What the folder picker returns. */
  folder: string;
  folders: string[];
  revealed: string[];
  emit: (event: string, payload?: unknown) => void;
  destination: string | null;
  writes: string[];
  dirty: boolean;
};
declare global {
  interface Window {
    sqlTest: Desktop;
  }
}

export async function mockDesktop(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const callbacks = new Map<number, (event: unknown) => void>();
    const events = new Map<string, Set<number>>();
    // Files outlive the page, like the disk does.
    const DISK = "mock-disk";
    const inside = (path: string, folder: string) =>
      path.startsWith(folder + "/");
    let next = 0;
    const desktop: Desktop = {
      selected: [],
      files: {},
      destination: null,
      writes: [],
      dirty: false,
      recent: [],
      folder: "",
      folders: [],
      revealed: [],
      emit: (event, payload) =>
        events
          .get(event)
          ?.forEach((n) => callbacks.get(n)?.({ id: n, event, payload })),
      action: (id) => desktop.emit("menu://action", { id }),
    };
    Object.assign(desktop, JSON.parse(sessionStorage.getItem(DISK) ?? "{}"));
    window.addEventListener("pagehide", () => {
      const { files, recent, folders } = desktop;
      try {
        sessionStorage.setItem(
          DISK,
          JSON.stringify({ files, recent, folders }),
        );
      } catch {
        // A test with a huge file does not reload the page.
      }
    });
    window.sqlTest = desktop;
    Object.assign(window, {
      __TAURI_OS_PLUGIN_INTERNALS__: {
        platform: "linux",
        os_type: "linux",
        arch: "x86_64",
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (name: string, id: number) =>
          events.get(name)?.delete(id),
      },
      __TAURI_INTERNALS__: {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main" },
        },
        transformCallback: (callback: (event: unknown) => void) => {
          callbacks.set(++next, callback);
          return next;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          const path = String(args.path);
          const entry = desktop.files[path];
          switch (cmd) {
            case "plugin:app|tauri_version":
            case "plugin:app|version":
              return "2.0.1";
            case "plugin:os|platform":
              return "linux";
            case "plugin:event|listen": {
              const name = String(args.event);
              const ids = events.get(name) ?? new Set<number>();
              ids.add(Number(args.handler));
              events.set(name, ids);
              return args.handler;
            }
            case "plugin:event|unlisten":
              events.get(String(args.event))?.delete(Number(args.eventId));
              return;
            case "sql_dirty":
              desktop.dirty = Boolean(args.dirty);
              // Outlives the page, like the flag in the native process.
              sessionStorage.setItem("mock-dirty", String(desktop.dirty));
              return;
            case "sql_recovery":
              if (args.drafts)
                localStorage.setItem(
                  "mock-drafts",
                  JSON.stringify(args.drafts),
                );
              return JSON.parse(localStorage.getItem("mock-drafts") ?? "[]");
            case "get_backend_host":
              return location.origin + "/api";
            case "take_pending_open_files":
              return [];
            case "recent_sql_files":
              return desktop.recent;
            case "remember_sql_file": {
              const known = desktop.recent.find((item) => item.path === path);
              desktop.recent = [
                known ?? { path, pinned: false },
                ...desktop.recent.filter((item) => item !== known),
              ];
              return;
            }
            case "pin_recent_sql_file":
              return (desktop.recent = desktop.recent.map((item) =>
                item.path === path
                  ? { path, pinned: Boolean(args.pinned) }
                  : item,
              ));
            case "clear_recent_sql_files":
              return (desktop.recent = desktop.recent.filter(
                (item) => item.pinned,
              ));
            case "script_folders":
              return desktop.folders;
            case "add_script_folder":
              return (desktop.folders = [...desktop.folders, desktop.folder]);
            case "remove_script_folder":
              return (desktop.folders = desktop.folders.filter(
                (folder) => folder !== path,
              ));
            case "list_scripts": {
              const names = new Set(
                Object.keys(desktop.files)
                  .filter((file) => inside(file, path))
                  .map((file) => file.slice(path.length + 1)),
              );
              const seen = new Map<string, boolean>();
              for (const name of names)
                seen.set(name.split("/")[0], name.includes("/"));
              return [...seen].map(([name, dir]) => ({
                path: path + "/" + name,
                name,
                dir,
              }));
            }
            case "index_scripts":
              return Object.keys(desktop.files).filter((file) =>
                desktop.folders.some((folder) => inside(file, folder)),
              );
            case "create_script":
            case "rename_script": {
              const name = String(args.name);
              const folder =
                cmd === "create_script"
                  ? path
                  : path.slice(0, path.lastIndexOf("/"));
              const target =
                folder + "/" + (name.endsWith(".sql") ? name : name + ".sql");
              if (desktop.files[target]) throw "Exists";
              desktop.files[target] = entry ?? { text: "", mtimeMs: 1 };
              if (entry) delete desktop.files[path];
              return target;
            }
            case "delete_script":
              delete desktop.files[path];
              return;
            case "reveal_script":
              desktop.revealed.push(path);
              return;
            case "choose_sql_files":
              return desktop.selected;
            case "choose_sql_destination":
              return desktop.destination;
            case "stat_sql_file":
            case "read_sql_file":
              if (!entry) throw "NotFound";
              if (entry.error) throw entry.error;
              return {
                path,
                encoding: "utf-8-bom",
                eol: "CRLF",
                readOnly: false,
                ...entry,
              };
            case "write_sql_file":
              if (entry?.readOnly) throw "ReadOnly";
              if (!args.force && entry?.mtimeMs !== args.expectedMtimeMs)
                throw "Changed";
              desktop.writes.push(path);
              desktop.files[path] = {
                text: String(args.text),
                mtimeMs: (entry?.mtimeMs ?? 0) + 1,
                encoding: String(args.encoding),
                eol: String(args.eol),
              };
              return {
                path,
                mtimeMs: desktop.files[path].mtimeMs,
                readOnly: false,
              };
            default:
              return null;
          }
        },
      },
    });
  });
}
