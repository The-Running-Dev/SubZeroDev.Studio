import { defineLandingPage } from "subzerodev-platform-ui-landing-page";

// The release this page offers. Change the version, sizes and hashes together:
// they are copied from the release's asset list.
const version = "0.2.2";
const repository = "https://github.com/The-Running-Dev/SubZeroDev.Studio";
const engine = "https://github.com/The-Running-Dev/SubZeroDev.GameEngine";

const packageFor = (suffix: string, size: string, sha256: string) => {
  const file = `SubZeroDev-Studio-${version}-${suffix}`;
  return { file, size, sha256, url: `${repository}/releases/download/v${version}/${file}` };
};

const windows = packageFor("win-x64.exe", "124 MB", "c3e3ed7911bab3b15c69c60629cda57b8de8a7ec1dfc864e748c1208862ad7c9");
const mac = packageFor("mac-universal.dmg", "228 MB", "f2ac85f89fdc08bc93bbe16b5102c2b6992e33ed5798dbd50e0ede8f12c10f85");
const linux = packageFor("linux-x86_64.AppImage", "130 MB", "33eacec469cf1d1ed7f516850ab20cf538769c19f7c92d16b56051c319fe8ab0");

const shot = (name: string, height: number, alt: string, caption: string, eager = false) => `
<figure class="shot">
  <a href="/screenshots/${name}.png"><img src="/screenshots/${name}.png" width="1201" height="${height}" alt="${alt}"${eager ? "" : ' loading="lazy"'}></a>
  <figcaption>${caption}</figcaption>
</figure>`;

const body = `
<header class="bar">
  <span class="mark"><img src="/icon.png" width="32" height="32" alt="">SubZeroDev Studio</span>
  <nav aria-label="Page sections">
    <a class="guide-link" href="/docs/">Guide</a>
    <a href="#tour">Tour</a>
    <a href="#start">Getting started</a>
    <a href="#install">Install</a>
    <a href="#privacy">Privacy</a>
    <a class="button small" href="#install">Download</a>
  </nav>
</header>
<main>
  <section class="hero">
    <p class="eyebrow">Desktop app &middot; Windows, macOS, Linux</p>
    <h1>Write the campaign. Play it. Measure it.</h1>
    <p class="lead">SubZeroDev Studio is a desktop editor for <a href="${engine}">SubZeroDev Game Engine</a> campaigns. Edit story graphs and world maps, playtest in the same window, and run up to 1,000 seeded playthroughs to see how the numbers fall.</p>
    <p class="actions">
      <a class="button" href="${windows.url}">Windows</a>
      <a class="button" href="${mac.url}">macOS</a>
      <a class="button" href="${linux.url}">Linux</a>
    </p>
    <p class="note">Version ${version}. Not code-signed, so your system asks you to <a href="#install">confirm the first launch</a>.</p>
    ${shot("playtest", 754, "Studio playing a story campaign: the scene text, two choices, and the story graph below", "A playtest running above the story graph. The story in these screenshots was made up for this page.", true)}
  </section>

  <section id="tour">
    <h2>What it does</h2>
    <p>Studio opens a campaign file, has the game engine check it, and lists what the engine reports. There are two kinds of campaign, story-graph and world-graph.</p>

    <div class="feature">
      <div>
        <h3>Story graph</h3>
        <p>See the scenes and how they connect. Edit scene text and choice labels in place, change where a choice goes, and add or remove scenes, choices and endings.</p>
      </div>
      ${shot("editor", 714, "The story graph with scene boxes joined by lines, above text fields for each scene and choice", "Graph and text, in one window.")}
    </div>

    <div class="feature">
      <div>
        <h3>World maps</h3>
        <p>Place, move and remove buildings and scenery, paint terrain, and set spawn points, exits, zones and edges. When other scenarios share a map, Studio names them and waits for <strong>Apply</strong> before changing it. Definition tables and settings are edited below the map.</p>
      </div>
      ${shot("world-map", 702, "A grid map with buildings, palm trees, a path and a dashed zone, above the definition tables", "One scenario&rsquo;s map and the campaign&rsquo;s definition tables.")}
    </div>

    <div class="feature">
      <div>
        <h3>Balancing</h3>
        <p>Run a batch of seeded playthroughs and read the minimum, median and maximum of each metric, then every run. Set targets, try a different value for one number in the campaign and compare, accept it or discard it, and export the report as a JSON file.</p>
      </div>
      ${shot("balancing", 724, "A finished batch of 500 runs with a table of metrics and one row per seed", "500 runs of the same story, with the spread of each metric.")}
    </div>
  </section>

  <section id="start">
    <h2>Getting started</h2>
    <ol class="steps">
      <li>
        <h3>Open or create a campaign</h3>
        <p>Choose <strong>Open campaign…</strong> and pick a campaign JSON file, or <strong>New story…</strong> and give it an id and a title. <strong>New story…</strong> makes a story-graph campaign; a world-graph campaign is opened from an existing file.</p>
      </li>
      <li>
        <h3>Edit</h3>
        <p>Type into a scene or a choice, or pick a map tool and click the map. <strong>Undo</strong> and <strong>Redo</strong> step through your changes. The window title shows <kbd>●</kbd> while changes are unsaved.</p>
      </li>
      <li>
        <h3>Save</h3>
        <p>The title shows <kbd>(does not pass)</kbd> while the engine reports an error. You can still save the file and fix it later.</p>
      </li>
      <li>
        <h3>Playtest</h3>
        <p>Choose <strong>Start playtest</strong> and pick actions as a player would. A world campaign also has <strong>Advance 1 tick</strong>.</p>
      </li>
      <li>
        <h3>Balance</h3>
        <p>Open <strong>Balancing</strong>, set the number of seeds (1 to 1,000) and a step limit, and choose <strong>Run batch</strong>. Moves are picked at random from each seed, or follow a route you played.</p>
      </li>
    </ol>
    <h3>Shortcuts</h3>
    <table>
      <thead><tr><th scope="col">Action</th><th scope="col">Windows and Linux</th><th scope="col">macOS</th></tr></thead>
      <tbody>
        <tr><th scope="row">New story</th><td><kbd>Ctrl+N</kbd></td><td><kbd>⌘N</kbd></td></tr>
        <tr><th scope="row">Open</th><td><kbd>Ctrl+O</kbd></td><td><kbd>⌘O</kbd></td></tr>
        <tr><th scope="row">Save</th><td><kbd>Ctrl+S</kbd></td><td><kbd>⌘S</kbd></td></tr>
        <tr><th scope="row">Save as</th><td><kbd>Ctrl+Shift+S</kbd></td><td><kbd>⇧⌘S</kbd></td></tr>
        <tr><th scope="row">Undo</th><td><kbd>Ctrl+Z</kbd></td><td><kbd>⌘Z</kbd></td></tr>
        <tr><th scope="row">Redo</th><td><kbd>Ctrl+Y</kbd> (Windows), <kbd>Ctrl+Shift+Z</kbd> (Linux)</td><td><kbd>⇧⌘Z</kbd></td></tr>
        <tr><th scope="row">Start playtest</th><td><kbd>F5</kbd></td><td><kbd>F5</kbd></td></tr>
        <tr><th scope="row">Stop playtest</th><td><kbd>Shift+F5</kbd></td><td><kbd>⇧F5</kbd></td></tr>
      </tbody>
    </table>
  </section>

  <section id="install">
    <h2>Download and install</h2>
    <p class="warning">Studio is <strong>not code-signed</strong>. Windows and macOS will warn you or refuse the first launch. The steps below show how to allow it. Only do so for a file you downloaded from this page or the <a href="${repository}/releases">releases page</a>.</p>
    <div class="columns">
      <div class="card">
        <h3>Windows</h3>
        <p><a class="button" href="${windows.url}">Download the installer</a></p>
        <p class="file">${windows.file} &middot; ${windows.size}</p>
        <ol>
          <li>Run the downloaded file.</li>
          <li>SmartScreen says it protected your PC from an unrecognised app. Choose <strong>More info</strong>, then <strong>Run anyway</strong>.</li>
          <li>Studio installs for your user only. Start it from the Start menu.</li>
        </ol>
      </div>
      <div class="card">
        <h3>macOS</h3>
        <p><a class="button" href="${mac.url}">Download the disk image</a></p>
        <p class="file">${mac.file} &middot; ${mac.size}</p>
        <ol>
          <li>Open the file and drag <strong>SubZeroDev Studio</strong> into <strong>Applications</strong>.</li>
          <li>Open Studio. macOS refuses because it cannot check the developer. Close the message.</li>
          <li>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>. Under <em>Security</em> choose <strong>Open Anyway</strong> and confirm. macOS remembers the choice.</li>
        </ol>
      </div>
      <div class="card">
        <h3>Linux</h3>
        <p><a class="button" href="${linux.url}">Download the AppImage</a></p>
        <p class="file">${linux.file} &middot; ${linux.size}</p>
        <ol>
          <li>Install FUSE 2 if you do not have it: <kbd>libfuse2</kbd>, or <kbd>libfuse2t64</kbd> on Ubuntu 24.04 and later.</li>
          <li>Make the file executable and run it:
            <pre><code>chmod +x ${linux.file}
./${linux.file}</code></pre>
          </li>
        </ol>
      </div>
    </div>
    <details>
      <summary>SHA-256 hashes, to check a download</summary>
      <dl class="hashes">
        <dt>${windows.file}</dt><dd><code>${windows.sha256}</code></dd>
        <dt>${mac.file}</dt><dd><code>${mac.sha256}</code></dd>
        <dt>${linux.file}</dt><dd><code>${linux.sha256}</code></dd>
      </dl>
    </details>

    <h3>Requirements</h3>
    <ul>
      <li>Windows 10 or later, x64.</li>
      <li>macOS 13 Ventura or later, on Apple silicon or Intel.</li>
      <li>Linux x64, on a major distribution in a version its maker still supports, with FUSE 2.</li>
    </ul>

    <h3>Updates</h3>
    <p>Studio looks for a newer release each time it starts. On Windows and Linux it downloads one in the background and installs it when you quit; on Linux the new AppImage is named for its version and replaces the old file in the same folder. On macOS it tells you a newer version exists and opens its release page if you ask, and you install it as you did the first. If the check fails, Studio carries on and tries again at the next start.</p>
  </section>

  <section id="privacy">
    <h2>Privacy and your files</h2>
    <ul>
      <li>Studio has no account, no telemetry and no crash reporting.</li>
      <li>The one network request in Studio&rsquo;s own code is the update check, which goes to GitHub at each start, followed on Windows and Linux by the download. There is no setting to turn it off.</li>
      <li>Studio is built on Electron and leaves Electron&rsquo;s spell checker on. Outside macOS, Electron may download spelling dictionaries from a Chromium server.</li>
      <li>Your campaign stays in the file you chose. Saving it also writes a <kbd>.studio.json</kbd> file beside it, which holds the layout of the story graph.</li>
      <li>Recent files, window size and recovery copies of unsaved changes are kept in Studio&rsquo;s data folder on your computer. After a crash, Studio offers to restore those changes.</li>
    </ul>
  </section>

  <section id="status">
    <h2>Status</h2>
    <p>Studio is young: the current release is ${version}. The <a href="/docs/">guide</a> and the <a href="${repository}#readme">README</a> cover using it. An AI authoring assistant is being built on the main branch and is <strong>not</strong> in this release.</p>
    <p>Found a problem? <a href="${repository}/issues">Open an issue</a>. Release notes are on the <a href="${repository}/releases/tag/v${version}">release page</a>.</p>
  </section>
</main>
<footer>SubZeroDev Studio by <a href="https://subzerodev.com/">SubZeroDev</a> &middot; <a href="${repository}">Source on GitHub</a></footer>`;

const title = "SubZeroDev Studio: an editor for SubZeroDev Game Engine campaigns";
const description = "Edit story graphs and world maps, playtest, and balance with seeded playthroughs. A desktop app for Windows, macOS and Linux.";
const canonical = "https://studio.subzerodev.com/";

const guide = `
<header class="bar">
  <a class="mark" href="/"><img src="/icon.png" width="32" height="32" alt="">SubZeroDev Studio</a>
  <nav aria-label="Page sections">
    <a class="guide-link" href="/docs/" aria-current="page">Guide</a>
    <a href="/#tour">Tour</a>
    <a href="/#start">Getting started</a>
    <a href="/#install">Install</a>
    <a href="/#privacy">Privacy</a>
    <a class="button small" href="/#install">Download</a>
  </nav>
</header>
<main class="guide">
  <section class="hero">
    <p class="eyebrow">Guide &middot; version ${version}</p>
    <h1>Using Studio</h1>
    <p class="lead">From a new story to a balanced one. Install steps are on the <a href="/#install">front page</a>.</p>
    <ul class="toc">
      <li><a href="#files">Campaign files</a></li>
      <li><a href="#story">Story graphs</a></li>
      <li><a href="#world">World maps</a></li>
      <li><a href="#playtest">Playtest</a></li>
      <li><a href="#balance">Balancing</a></li>
      <li><a href="#safety">Saving and recovery</a></li>
    </ul>
  </section>

  <section id="files">
    <h2>Campaign files</h2>
    <p>A campaign is a JSON file that <a href="${engine}">SubZeroDev Game Engine</a> reads. <strong>Open campaign…</strong> loads one and asks the engine to check it; what the engine reports is listed under the toolbar. <strong>New story…</strong> takes an id (lower-case letters, digits and hyphens) and a title, and makes a story-graph campaign. <strong>File &gt; Open Recent</strong> reopens earlier files.</p>
    <p>A campaign that includes other campaigns finds them in its own folder, by their id and version.</p>
  </section>

  <section id="story">
    <h2>Story graphs</h2>
    <ul>
      <li>Edit scene text and choice labels in place, and change where a choice goes.</li>
      <li><strong>Add scene</strong>, <strong>Remove scene</strong>, <strong>Add choice</strong> and <strong>Add ending</strong> act on what is selected in the graph.</li>
      <li>The graph&rsquo;s layout is saved in a <kbd>.studio.json</kbd> file beside the campaign, not inside it.</li>
    </ul>
  </section>

  <section id="world">
    <h2>World maps</h2>
    <p>Pick a scenario under <strong>View</strong>, then a <strong>Tool</strong>:</p>
    <dl>
      <dt>Place building, Place scenery</dt><dd>Choose a definition and a rotation, then click a cell.</dd>
      <dt>Move</dt><dd>Click a placed item, then its new cell.</dd>
      <dt>Paint terrain</dt><dd>Paint cells with a terrain the campaign offers.</dd>
      <dt>Spawn point, Exit, Zone cells</dt><dd>Mark where play starts, where it leaves, and named areas.</dd>
      <dt>Draw edge</dt><dd>Click the cell it starts at, then the cell it goes to.</dd>
    </dl>
    <p>If other scenarios use the same map, Studio names them and waits for <strong>Apply</strong>. Below the map are the campaign&rsquo;s definition tables (add, edit and remove rows) and its settings.</p>
  </section>

  <section id="playtest">
    <h2>Playtest</h2>
    <p><strong>Start playtest</strong> (<kbd>F5</kbd>) plays the campaign as it stands, and <kbd>Shift+F5</kbd> stops it. Choose actions as a player would; a world campaign can also <strong>Advance 1 tick</strong>. If the game is waiting on a result from a host application, Studio asks you to report how it ended. A campaign the engine cannot check cannot be played.</p>
  </section>

  <section id="balance">
    <h2>Balancing</h2>
    <ol>
      <li>Open <strong>Balancing</strong>. Set <strong>Seeds</strong> (1 to 1,000) and a <strong>Step limit</strong>.</li>
      <li>Under <strong>Moves</strong>, pick seeded random, or play a route and choose <strong>Use the current playtest as the route</strong>.</li>
      <li><strong>Run batch</strong>. Read the minimum, median and maximum of each metric, then each run.</li>
      <li><strong>Add target</strong> to count the runs that meet or miss a range.</li>
      <li>Under <strong>Try a change to</strong>, give one number a new value and compare. <strong>Accept</strong> puts it in the campaign; <strong>Discard</strong> drops it.</li>
      <li><strong>Export report</strong> writes the results to a JSON file.</li>
    </ol>
  </section>

  <section id="safety">
    <h2>Saving and recovery</h2>
    <ul>
      <li><kbd>●</kbd> in the title means unsaved changes. <kbd>(does not pass)</kbd> means the engine reports an error; you can still save.</li>
      <li>If the file changes on disk while it is open, Studio tells you, and where your copy differs you choose <strong>Overwrite</strong> or <strong>Reload</strong>.</li>
      <li>After a crash, Studio offers to <strong>Restore</strong> or <strong>Discard</strong> the unsaved changes.</li>
      <li>If checks stop running, choose <strong>Retry</strong> in the banner.</li>
    </ul>
    <p>Found a problem? <a href="${repository}/issues">Open an issue</a>.</p>
  </section>
</main>
<footer>SubZeroDev Studio by <a href="https://subzerodev.com/">SubZeroDev</a> &middot; <a href="${repository}">Source on GitHub</a></footer>`;

export default defineLandingPage({
  styles: ["site/page.css"],
  routes: [
    {
      path: "/",
      body,
      metadata: {
        title,
        description,
        canonicalUrl: canonical,
        themeColor: "#1c2250",
        icons: [{ rel: "icon", href: "/icon.png", type: "image/png" }],
        openGraph: { title, description, type: "website", url: canonical, imageUrl: `${canonical}screenshots/playtest.png`, imageWidth: 1201, imageHeight: 754 },
      },
    },
    {
      path: "/docs/",
      body: guide,
      metadata: {
        title: "Using SubZeroDev Studio",
        description: "Campaign files, story graphs, world maps, playtesting and balancing.",
        canonicalUrl: "https://studio.subzerodev.com/docs/",
      },
    },
  ],
});
