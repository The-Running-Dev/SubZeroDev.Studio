// Which recovery copies belong to which window, and which are offered when Studio starts. A window
// owns every copy it wrote or restored; saving or closing deletes them, since a window closes clean or
// after the author chose Discard. A copy no live window owns is left from a crash or a kill: it is
// offered once, newest first, unless its campaign file was saved after it, which makes it stale.
import { stat } from "node:fs/promises";
import type { PortableCampaign, RecoveryAnswer, RecoveryEntry, Result, StudioError } from "../shared/contract.js";
import { recoveryKey, type RecoveryFiles } from "../files/recovery.js";

interface WindowState {
  /** The key the window's copies go under while its campaign has no file. */
  unsavedKey: string | null;
  /** Every key the window wrote or restored. */
  readonly owned: Set<string>;
  /** Copies offered to the window and not answered yet. */
  readonly offered: Set<string>;
}

export class WindowRecovery {
  readonly #files: RecoveryFiles;
  readonly #newUnsavedKey: () => string;
  readonly #windows = new Map<number, WindowState>();

  constructor(files: RecoveryFiles, newUnsavedKey: () => string) {
    this.#files = files;
    this.#newUnsavedKey = newUnsavedKey;
  }

  /** The same files as a fresh start of Studio sees them: no window owns anything yet. */
  restarted(): WindowRecovery {
    return new WindowRecovery(this.#files, this.#newUnsavedKey);
  }

  /** Writes the window's copy: under its path's key, or its own key while the campaign has no file. */
  async write(windowId: number, campaignPath: string | null, document: PortableCampaign): Promise<Result<void, StudioError>> {
    const window = this.#window(windowId);
    const key = campaignPath === null ? (window.unsavedKey ??= this.#newUnsavedKey()) : recoveryKey(campaignPath);
    // Owned before the write starts, so a save or close that follows deletes it.
    window.owned.add(key);
    const written = await this.#files.writeRecovery(key, campaignPath, document);
    return written.ok ? written : { ok: false, error: { kind: "file", error: written.error } };
  }

  /** The window saved: its copies are older than the file now. */
  async saved(windowId: number): Promise<void> {
    const window = this.#windows.get(windowId);
    if (window === undefined) return;
    const keys = [...window.owned];
    window.owned.clear();
    await Promise.all(keys.map((key) => this.#files.deleteRecovery(key)));
  }

  /** The window closed, clean or discarded: its copies go. */
  async closed(windowId: number): Promise<void> {
    await this.saved(windowId);
    this.#windows.delete(windowId);
  }

  /**
   * Answers the copy the window was offered, if `answer` is given, then returns the next copy to offer
   * it, or null. Restoring hands the copy to the window and offers nothing more; discarding deletes it.
   * An answer for a copy the window was not offered is ignored.
   */
  async next(windowId: number, answer?: RecoveryAnswer): Promise<Result<RecoveryEntry | null, StudioError>> {
    const window = this.#window(windowId);
    if (answer !== undefined && window.offered.delete(answer.key)) {
      if (answer.restore) {
        window.owned.add(answer.key);
        // The restored campaign's copies go on under this key, whether or not it has a file.
        // A copy of a saved file keeps its path's key: the window's next new story must not write over it.
        if (answer.key.startsWith("unsaved-")) window.unsavedKey = answer.key;
        return { ok: true, value: null };
      }
      await this.#files.deleteRecovery(answer.key);
    }
    const taken = new Set<string>();
    for (const [id, other] of this.#windows) {
      for (const key of other.owned) taken.add(key);
      if (id !== windowId) for (const key of other.offered) taken.add(key);
    }
    const offerable: RecoveryEntry[] = [];
    for (const entry of await this.#files.listRecovery()) {
      if (taken.has(entry.key)) continue;
      if (await stale(entry)) {
        await this.#files.deleteRecovery(entry.key);
        continue;
      }
      offerable.push(entry);
    }
    const newest = offerable.toSorted((a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt))[0] ?? null;
    if (newest !== null) window.offered.add(newest.key);
    return { ok: true, value: newest };
  }

  #window(windowId: number): WindowState {
    let window = this.#windows.get(windowId);
    if (window === undefined) {
      window = { unsavedKey: null, owned: new Set(), offered: new Set() };
      this.#windows.set(windowId, window);
    }
    return window;
  }
}

/** True when the copy's campaign file was written after it: the file holds newer work than the copy. */
async function stale(entry: RecoveryEntry): Promise<boolean> {
  if (entry.campaignPath === null) return false;
  try {
    return (await stat(entry.campaignPath)).mtimeMs > Date.parse(entry.writtenAt);
  } catch {
    // No file to be newer than: the copy is all there is.
    return false;
  }
}
