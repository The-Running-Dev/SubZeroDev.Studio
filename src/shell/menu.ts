// The application menu. Its items that act on a campaign do nothing in the main process: they tell
// the focused window, which owns the campaign and its history, through `EVENTS.menuCommand`.
import type { MenuItemConstructorOptions } from "electron";
import type { MenuCommand } from "../shared/contract.js";

export function menuTemplate(send: (command: MenuCommand) => void, platform: NodeJS.Platform): MenuItemConstructorOptions[] {
  const command = (label: string, accelerator: string, name: MenuCommand): MenuItemConstructorOptions => ({ label, accelerator, click: () => send(name) });
  return [
    ...(platform === "darwin" ? [{ role: "appMenu" } as const] : []),
    {
      label: "&File",
      submenu: [
        command("&Open…", "CmdOrCtrl+O", "open"),
        command("&Save", "CmdOrCtrl+S", "save"),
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
