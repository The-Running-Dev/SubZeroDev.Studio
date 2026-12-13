// Getting the next version of Studio (design, *Distribution*, *Upgrade*). On Windows and Linux,
// electron-updater downloads a newer release in the background and installs it when Studio quits;
// nothing here ever quits Studio or closes a window to install it. On macOS, an unsigned app cannot
// install its own update, so Studio reads the newest release's version and shows where to download
// it, and downloads nothing. A check that fails is logged and shown to nobody; the next start
// checks again. Everything Electron-specific comes in through `UpdateHost`, so this is tested
// without Electron.

/** The releases Studio updates from: the `publish` block of `electron-builder.yml` names the same. */
export const RELEASES = { owner: "The-Running-Dev", repo: "SubZeroDev.Studio" } as const;

/**
 * An environment variable that points the check at another feed: a folder served over HTTP that
 * holds `latest.yml`, `latest-linux.yml` and the packages they name. The packaged-update checks set it;
 * it also turns the check on in an unpackaged build, which otherwise never checks.
 */
export const FEED_VARIABLE = "STUDIO_UPDATE_FEED";

/** The page of the release tagged for `version`. */
export function releasePage(version: string): string {
  return `https://github.com/${RELEASES.owner}/${RELEASES.repo}/releases/tag/v${version}`;
}

/** Where macOS reads the newest version from: the update metadata of the latest release, or of the feed. */
export function versionFile(feed: string | undefined): string {
  if (feed !== undefined) return `${feed.replace(/\/+$/, "")}/latest.yml`;
  // GitHub's `latest` skips drafts and pre-releases, as electron-updater does on the other platforms.
  return `https://github.com/${RELEASES.owner}/${RELEASES.repo}/releases/latest/download/latest.yml`;
}

/** The `version:` that update metadata (`latest.yml`) names, or null when it names none. */
export function metadataVersion(text: string): string | null {
  const match = /^version:[ \t]*['"]?([^'"\s]+)['"]?[ \t]*$/m.exec(text);
  return match?.[1] ?? null;
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Whether `candidate` is a higher semantic version than `current`; false when either is not one. */
export function isNewer(candidate: string, current: string): boolean {
  const a = SEMVER.exec(candidate);
  const b = SEMVER.exec(current);
  if (a === null || b === null) return false;
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference !== 0) return difference > 0;
  }
  return comparePrerelease(a[4], b[4]) > 0;
}

/** Semantic-versioning precedence of two pre-release parts: none ranks above any. */
function comparePrerelease(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const left = a.split(".");
  const right = b.split(".");
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const x = left[index];
    const y = right[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumber = /^\d+$/.test(x);
    const yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return Number(x) - Number(y);
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The part of electron-updater's `AppUpdater` Studio uses. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableDifferentialDownload: boolean;
  forceDevUpdateConfig: boolean;
  logger: UpdateLog | null;
  setFeedURL(options: { provider: "generic"; url: string }): void;
  on(event: "update-downloaded", listener: (info: { version: string }) => void): unknown;
  /** Rejects when the check fails; `downloadPromise` rejects when the download does. */
  checkForUpdates(): Promise<{ readonly downloadPromise?: Promise<unknown> | null } | null>;
}

export interface UpdateLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface UpdateHost {
  readonly platform: NodeJS.Platform;
  /** The running version, `app.getVersion()`. */
  readonly version: string;
  readonly packaged: boolean;
  /** `FEED_VARIABLE`'s value, if set. */
  readonly feed: string | undefined;
  /** electron-updater's updater; asked for only on Windows and Linux. */
  readonly updater: () => Updater;
  /** Reads a URL's body as text, failing on a status other than 2xx. */
  readonly fetchText: (url: string) => Promise<string>;
  /** Tells the author that `version` exists and that `page` is where to download it. */
  readonly notify: (version: string, page: string) => Promise<void>;
  readonly log: UpdateLog;
}

export interface UpdateNotice {
  readonly type: "info";
  readonly title: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: readonly ["Open the release page", "Later"];
  readonly defaultId: 0;
  readonly cancelId: 1;
  readonly noLink: true;
}

/** The macOS notice for `version`: button 0 opens its release page; Later, and Escape, close it. */
export function updateNotice(version: string): UpdateNotice {
  return {
    type: "info",
    title: "SubZeroDev Studio",
    message: `SubZeroDev Studio ${version} is available.`,
    detail: "Download it from its release page and replace this copy of Studio with it.",
    buttons: ["Open the release page", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
}

const PREFIX = "Studio update: ";

/**
 * Checks once for a newer version. Resolves when the check (and, on macOS, the notice) is done; never
 * rejects, since a failed check changes nothing for the author. On Windows and Linux a download goes on
 * after it resolves.
 */
export async function checkForUpdates(host: UpdateHost): Promise<void> {
  if (!host.packaged && host.feed === undefined) return;
  const log: UpdateLog = {
    info: (message) => host.log.info(PREFIX + message),
    warn: (message) => host.log.warn(PREFIX + message),
    error: (message) => host.log.error(PREFIX + message),
  };
  try {
    if (host.platform === "darwin") await announce(host, log);
    else await download(host, log);
  } catch (error: unknown) {
    log.error(`the check failed: ${describe(error)}`);
  }
}

async function announce(host: UpdateHost, log: UpdateLog): Promise<void> {
  const url = versionFile(host.feed);
  log.info(`reading ${url}`);
  const version = metadataVersion(await host.fetchText(url));
  if (version === null) throw new Error(`${url} names no version.`);
  if (!isNewer(version, host.version)) {
    log.info(`${host.version} is current; the latest release is ${version}`);
    return;
  }
  log.info(`${version} is available; showing where to download it`);
  await host.notify(version, releasePage(version));
}

async function download(host: UpdateHost, log: UpdateLog): Promise<void> {
  const updater = host.updater();
  updater.logger = log;
  updater.autoDownload = true;
  // Installs as Studio quits on its own; `quitAndInstall` is never called, so no window is closed for it.
  updater.autoInstallOnAppQuit = true;
  // Delta updates are out of scope: always the whole package.
  updater.disableDifferentialDownload = true;
  if (host.feed !== undefined) {
    updater.forceDevUpdateConfig = !host.packaged;
    updater.setFeedURL({ provider: "generic", url: host.feed });
  }
  updater.on("update-downloaded", (info) => log.info(`downloaded ${info.version}; it installs when Studio quits`));
  // A failed check rejects here and reaches `checkForUpdates`'s catch. electron-updater also logs both
  // failures through `logger` itself, with their stacks.
  const result = await updater.checkForUpdates();
  result?.downloadPromise?.catch((error: unknown) => log.error(`the download failed: ${describe(error)}`));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
