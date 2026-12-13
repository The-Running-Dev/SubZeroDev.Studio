// Which file each window has open, and its saves one after another. No Electron here, so it is
// tested under Node; `studio.ts` keys it by the window's `webContents` id.
import type { FileError, PortableCampaign, Result, Revision, SavedCampaign, StudioError } from "../shared/contract.js";

export type SaveFile = (path: string, document: PortableCampaign, expectedDigest: string | null) => Promise<Result<{ digest: string }, FileError>>;

interface WindowFile {
  path: string;
  digest: string;
  /** The save in progress, if any; the next one waits for it. */
  queue: Promise<unknown>;
}

export class WindowFiles {
  readonly #files = new Map<number, WindowFile>();
  readonly #saveFile: SaveFile;

  constructor(saveFile: SaveFile) {
    this.#saveFile = saveFile;
  }

  /** The window now has this file open, as it was on disk. */
  opened(windowId: number, path: string, digest: string): void {
    this.#files.set(windowId, { path, digest, queue: Promise.resolve() });
  }

  /** The file the window has open, or null before it opens one. */
  pathOf(windowId: number): string | null {
    return this.#files.get(windowId)?.path ?? null;
  }

  closed(windowId: number): void {
    this.#files.delete(windowId);
  }

  /**
   * Saves over the window's file. Without `overwrite` the file must still hold what the window last
   * read or wrote, or the save is refused as `changed-on-disk`. Saves from one window run one at a time.
   */
  save(windowId: number, document: PortableCampaign, revision: Revision, overwrite: boolean): Promise<Result<SavedCampaign, StudioError>> {
    const file = this.#files.get(windowId);
    if (file === undefined) return Promise.resolve({ ok: false, error: { kind: "file", error: { kind: "not-found", path: "" } } });
    const saving = file.queue.then(async (): Promise<Result<SavedCampaign, StudioError>> => {
      let written: Result<{ digest: string }, FileError>;
      try {
        written = await this.#saveFile(file.path, document, overwrite ? null : file.digest);
      } catch (error) {
        // Nothing crosses the bridge as a throw.
        written = { ok: false, error: { kind: "io", path: file.path, code: error instanceof Error ? error.message : String(error) } };
      }
      if (!written.ok) return { ok: false, error: { kind: "file", error: written.error } };
      file.digest = written.value.digest;
      return { ok: true, value: { path: file.path, digest: written.value.digest, revision } };
    });
    file.queue = saving;
    return saving;
  }
}
