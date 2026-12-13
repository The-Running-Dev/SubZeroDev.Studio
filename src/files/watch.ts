// Watches one campaign file for changes made outside Studio. The folder is watched, not the file: a
// save that replaces the file by a rename (as Studio's own does, and most editors') ends a watch on the
// file itself. Bursts of events, which one save makes several of, are one call.
import { watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";

export interface WatchOptions {
  /** How long the file must be quiet before `onChange` is called, in milliseconds. */
  readonly delay?: number;
}

export function watchCampaignFile(path: string, onChange: () => void, options: WatchOptions = {}): { dispose(): void } {
  const delay = options.delay ?? 100;
  // Windows and macOS file names ignore case by default.
  const fold = process.platform === "linux" ? (name: string) => name : (name: string) => name.toLowerCase();
  const name = fold(basename(path));
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(dirname(path), { persistent: false }, (_event, filename) => {
      // Some platforms do not say which file changed; then any change may be this one.
      if (disposed || (filename !== null && fold(filename.toString()) !== name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!disposed) onChange();
      }, delay);
    });
    // A folder that goes away ends the watch; there is nothing left to tell.
    watcher.on("error", () => watcher?.close());
  } catch (error) {
    // A folder that cannot be watched means outside changes go unseen, not that the file cannot be edited.
    console.error(error);
  }
  return {
    dispose() {
      disposed = true;
      clearTimeout(timer);
      watcher?.close();
    },
  };
}
