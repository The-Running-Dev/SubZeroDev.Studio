// The application menu. Its items that act on a campaign do nothing in the main process: they tell
// the window they were chosen in, which owns the campaign and its history, through `EVENTS.menuCommand`.
import type { BaseWindow, MenuItemConstructorOptions } from "electron";
import type { MenuCommand } from "../shared/contract.js";

/** The recent files File > Open Recent lists, most recent first, and what choosing one does. */
export interface RecentMenu {
  readonly paths: readonly string[];
  open(path: string, window: BaseWindow | undefined): void;
}

/**
 * `send` gets the window Electron says the item was chosen in, when it says one. Each item's id is its
 * command, so a script can find and choose it the way a person does; a recent file's is `recent-<i>`.
 */
export function menuTemplate(
  send: (command: MenuCommand, window: BaseWindow | undefined) => void,
  platform: NodeJS.Platform,
  recent?: RecentMenu,
): MenuItemConstructorOptions[] {
  const command = (label: string, accelerator: string, name: MenuCommand): MenuItemConstructorOptions => ({
    id: name,
    label,
    accelerator,
    click: (_item, window) => send(name, window),
  });
  return [
    ...(platform === "darwin" ? [{ role: "appMenu" } as const] : []),
    {
      label: "&File",
      submenu: [
        command("&New Story…", "CmdOrCtrl+N", "new-story-graph"),
        command("&Open…", "CmdOrCtrl+O", "open"),
        ...(recent === undefined ? [] : [{ label: "Open &Recent", submenu: recentItems(recent) }]),
        command("&Save", "CmdOrCtrl+S", "save"),
        command("Save &As…", "Shift+CmdOrCtrl+S", "save-as"),
        { type: "separator" },
        platform === "darwin" ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "&Edit",
      // Undo and redo are the campaign's, not a text field's: one history for every view.
      submenu: [
        command("&Undo", "CmdOrCtrl+Z", "undo"),
        command("&Redo", platform === "win32" ? "Ctrl+Y" : "Shift+CmdOrCtrl+Z", "redo"),
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "&Playtest",
      submenu: [command("&Start Playtest", "F5", "start-playtest"), command("S&top Playtest", "Shift+F5", "stop-playtest")],
    },
    { label: "&View", submenu: [{ role: "toggleDevTools" }] },
  ];
}

function recentItems(recent: RecentMenu): MenuItemConstructorOptions[] {
  if (recent.paths.length === 0) return [{ label: "No Recent Files", enabled: false }];
  return recent.paths.map((path, index) => ({
    id: `recent-${index}`,
    // A single & marks the access key; a path's own is doubled to show as itself.
    label: path.replaceAll("&", "&&"),
    click: (_item, window) => recent.open(path, window),
  }));
}
