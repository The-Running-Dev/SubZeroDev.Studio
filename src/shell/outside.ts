// Tells a window when its campaign file changes outside Studio. A change is a readable campaign whose
// digest is not the one the window holds: the window's own save writes the digest it then holds, so it
// is never one. A file half written, or gone, is not yet a change; the write that finishes it is. The
// window is told once per digest, so a burst of writes of one campaign is one notice.
import type { FileError, Result } from "../shared/contract.js";
import { samePath } from "../files/paths.js";

export interface OutsideChangeDeps {
  watch(path: string, onChange: () => void): { dispose(): void };
  readDigest(path: string): Promise<Result<string, FileError>>;
  /** The digest the window holds, and a promise that settles once its saves in progress have. */
  readonly files: { digestOf(windowId: number): string | null; settled(windowId: number): Promise<void> };
  notify(windowId: number): void;
}

interface Followed {
  readonly path: string;
  readonly watcher: { dispose(): void };
  /** The digest the window was last told of; null once the file is back to what the window holds. */
  notified: string | null;
}

export class OutsideChanges {
  readonly #deps: OutsideChangeDeps;
  readonly #followed = new Map<number, Followed>();

  constructor(deps: OutsideChangeDeps) {
    this.#deps = deps;
  }

  /** Watches the file the window now holds. The same file again changes nothing. */
  follow(windowId: number, path: string): void {
    const current = this.#followed.get(windowId);
    if (current !== undefined && samePath(current.path, path)) return;
    current?.watcher.dispose();
    const watcher = this.#deps.watch(path, () => void this.check(windowId));
    this.#followed.set(windowId, { path, watcher, notified: null });
  }

  closed(windowId: number): void {
    this.#followed.get(windowId)?.watcher.dispose();
    this.#followed.delete(windowId);
  }

  /** Reads the file and tells the window when it holds a campaign the window does not. */
  async check(windowId: number): Promise<void> {
    const { files } = this.#deps;
    await files.settled(windowId);
    const followed = this.#followed.get(windowId);
    if (followed === undefined) return;
    const before = files.digestOf(windowId);
    const read = await this.#deps.readDigest(followed.path);
    // A save that started while the file was read may have written it: the window holds its digest once it settles.
    await files.settled(windowId);
    if (this.#followed.get(windowId) !== followed || !read.ok) return;
    if (read.value === before || read.value === files.digestOf(windowId)) {
      followed.notified = null;
      return;
    }
    if (read.value === followed.notified) return;
    followed.notified = read.value;
    this.#deps.notify(windowId);
  }
}
