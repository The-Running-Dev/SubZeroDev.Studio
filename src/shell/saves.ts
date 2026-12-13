// Which file each window has open, and its saves one after another. No Electron here, so it is
// tested under Node; `studio.ts` keys it by the window's `webContents` id.
import type { FileError, PortableCampaign, Result, Revision, SavedCampaign, StudioError } from "../shared/contract.js";

export type SaveFile = (path: string, document: PortableCampaign, expectedDigest: string | null) => Promise<Result<{ digest: string }, FileError>>;

interface WindowFile {
  path: string;
  digest: string;
}

export class WindowFiles {
  readonly #files = new Map<number, WindowFile>();
  /** Each window's save in progress, if any; the next one, to whichever file, waits for it. */
  readonly #queues = new Map<number, Promise<unknown>>();
  readonly #saveFile: SaveFile;

  constructor(saveFile: SaveFile) {
    this.#saveFile = saveFile;
  }

  /** The window now has this file open, as it was on disk. */
  opened(windowId: number, path: string, digest: string): void {
    this.#files.set(windowId, { path, digest });
  }

  /** The file the window has open, or null before it opens or first saves one. */
  pathOf(windowId: number): string | null {
    return this.#files.get(windowId)?.path ?? null;
  }

  /** The digest of what the window last read from or wrote to its file, or null before it has one. */
  digestOf(windowId: number): string | null {
    return this.#files.get(windowId)?.digest ?? null;
  }

  /** Settles once the window's saves asked for so far have, whatever their result. */
  async settled(windowId: number): Promise<void> {
    await this.#queues.get(windowId);
  }

  closed(windowId: number): void {
    this.#files.delete(windowId);
    this.#queues.delete(windowId);
  }

  /**
   * Saves over the window's file. Without `overwrite` the file must still hold what the window last
   * read or wrote, or the save is refused as `changed-on-disk`. Saves from one window run one at a time,
   * and each goes to the file the window has when it runs, so a save after a Save As writes the new file.
   */
  save(windowId: number, document: PortableCampaign, revision: Revision, overwrite: boolean): Promise<Result<SavedCampaign, StudioError>> {
    return this.#queued(windowId, async () => {
      const file = this.#files.get(windowId);
      if (file === undefined) return { ok: false, error: { kind: "file", error: { kind: "not-found", path: "" } } };
      return this.#write(windowId, file.path, document, revision, overwrite ? null : file.digest);
    });
  }

  /**
   * Writes the campaign to `path`, whatever that file held, and the window then has it open. A null
   * path is a cancelled dialog: nothing is written and the window keeps the file it had, if any. A
   * failed write keeps it too.
   */
  saveAs(windowId: number, path: string | null, document: PortableCampaign, revision: Revision): Promise<Result<SavedCampaign | null, StudioError>> {
    if (path === null) return Promise.resolve({ ok: true, value: null });
    return this.#queued(windowId, () => this.#write(windowId, path, document, revision, null));
  }

  async #write(windowId: number, path: string, document: PortableCampaign, revision: Revision, expectedDigest: string | null): Promise<Result<SavedCampaign, StudioError>> {
    let written: Result<{ digest: string }, FileError>;
    try {
      written = await this.#saveFile(path, document, expectedDigest);
    } catch (error) {
      // Nothing crosses the bridge as a throw.
      written = { ok: false, error: { kind: "io", path, code: error instanceof Error ? error.message : String(error) } };
    }
    if (!written.ok) return { ok: false, error: { kind: "file", error: written.error } };
    this.#files.set(windowId, { path, digest: written.value.digest });
    return { ok: true, value: { path, digest: written.value.digest, revision } };
  }

  #queued<T>(windowId: number, run: () => Promise<T>): Promise<T> {
    const next = (this.#queues.get(windowId) ?? Promise.resolve()).then(run);
    // A failed run must not stop the window's later saves.
    this.#queues.set(windowId, next.catch(() => undefined));
    return next;
  }
}
