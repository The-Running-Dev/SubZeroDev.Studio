// The recent files: the 10 campaigns opened or saved most recently, kept in `settings.json` and shown
// under File > Open Recent. Each change reads the settings and writes them back, one at a time, so no
// change is lost and the rest of the settings stay as they are.
import type { SettingsFiles } from "../files/settings.js";
import type { Settings } from "../shared/contract.js";
import { DEFAULT_SETTINGS, withoutRecent, withRecent } from "../files/settings.js";

export class RecentFiles {
  readonly #settings: SettingsFiles;
  readonly #onChange: (paths: readonly string[]) => void;
  readonly #platform: NodeJS.Platform;
  #paths: readonly string[] = [];
  #queue: Promise<unknown> = Promise.resolve();

  constructor(settings: SettingsFiles, onChange: (paths: readonly string[]) => void, platform: NodeJS.Platform = process.platform) {
    this.#settings = settings;
    this.#onChange = onChange;
    this.#platform = platform;
  }

  /** Most recent first. */
  get paths(): readonly string[] {
    return this.#paths;
  }

  load(): Promise<void> {
    return this.#queued(async () => this.#show((await this.#settings.readSettings()).recentFiles));
  }

  add(path: string): Promise<void> {
    return this.#change((settings) => withRecent(settings, path, this.#platform));
  }

  remove(path: string): Promise<void> {
    return this.#change((settings) => withoutRecent(settings, path, this.#platform));
  }

  #change(update: (settings: Settings) => Settings): Promise<void> {
    return this.#queued(async () => {
      const stored = await this.#settings.readStoredSettings();
      if (stored === "unreadable") {
        // A file Studio cannot read is left as it is, so a passing lock or a hand edit does not cost the
        // other settings. The change still shows for this run.
        this.#show(update({ ...DEFAULT_SETTINGS, recentFiles: this.#paths }).recentFiles);
        return;
      }
      const next = update(stored ?? DEFAULT_SETTINGS);
      // Shown even when the write fails: the list is right for this run, and the next write may land.
      const written = await this.#settings.writeSettings(next);
      if (!written.ok) console.error(written.error);
      this.#show(next.recentFiles);
    });
  }

  #show(paths: readonly string[]): void {
    this.#paths = paths;
    this.#onChange(paths);
  }

  #queued(run: () => Promise<void>): Promise<void> {
    const next = this.#queue.then(() => this.#settings.exclusive(run), () => this.#settings.exclusive(run));
    this.#queue = next;
    return next;
  }
}
