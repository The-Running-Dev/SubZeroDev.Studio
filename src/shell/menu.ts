// The application menu. Its items that act on a campaign do nothing in the main process: they tell
// the window they were chosen in, which owns the campaign and its history, through `EVENTS.menuCommand`.
import type { BaseWindow, MenuItemConstructorOptions } from "electron";
import type { MenuCommand } from "../shared/contract.js";

/**
 * `send` gets the window Electron says the item was chosen in, when it says one. Each item's id is its
 * command, so a script can find and choose it the way a person does.
 */
export function menuTemplate(send: (command: MenuCommand, window: BaseWindow | undefined) => void, platform: NodeJS.Platform): MenuItemConstructorOptions[] {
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
