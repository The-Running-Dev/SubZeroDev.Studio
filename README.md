# SubZeroDev.Studio
Content tooling for SubZeroDev Game Engine campaigns: a visual editor, balancing tools and an AI authoring assistant.

## Install

Download the package for your platform from the
[latest release](https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/latest). Studio is
not code-signed, so each platform asks you to confirm the first launch once.

Studio looks for a newer release each time it starts. On Windows and Linux it downloads one in the
background and installs it when you quit Studio; nothing you have open is closed for it. On macOS it
tells you a newer version exists and opens its release page if you ask; install it the same way as
the first. If the check fails, Studio carries on and tries again at the next start.

### Windows

1. Download `SubZeroDev-Studio-<version>-win-x64.exe` and run it.
2. Windows SmartScreen says it protected your PC from an unrecognised app. Choose **More info**, then
   **Run anyway**.
3. Studio installs for your user only and starts from the Start menu.

### macOS

1. Download `SubZeroDev-Studio-<version>-mac-universal.dmg`, open it and drag **SubZeroDev Studio**
   into **Applications**. The one app runs on Apple silicon and Intel Macs.
2. Open Studio. macOS refuses because it cannot check the developer; close the message.
3. Open **System Settings**, then **Privacy & Security**, and under *Security* choose **Open Anyway**
   for SubZeroDev Studio. Confirm, and Studio opens. macOS remembers the choice.

### Linux

1. Download `SubZeroDev-Studio-<version>-linux-x86_64.AppImage`.
2. Make it executable and run it:

   ```sh
   chmod +x SubZeroDev-Studio-<version>-linux-x86_64.AppImage
   ./SubZeroDev-Studio-<version>-linux-x86_64.AppImage
   ```

   An AppImage needs FUSE 2 (`libfuse2`, or `libfuse2t64` on Ubuntu 24.04 and later). An update
   replaces the file with one named for the new version, in the same folder.

## Use

**Open…** (Ctrl+O, ⌘O on macOS) opens a campaign file and checks it. For a story-graph campaign, each node's text
and each choice's label can be edited in place; **Save** (Ctrl+S) writes the file, and **Undo** and **Redo**
step through every change. The window title shows `●` while there are unsaved changes and `(does not pass)`
while the engine reports an error; a campaign that does not pass can still be saved.

For a world-graph campaign, the map section shows one scenario's map with what stands on it; choosing another
scenario is not an edit. Its tools place, move and remove buildings and scenery, paint terrain, and set spawn
points, exits, zones and edges, offering only the definitions the campaign has. A change to a map that other
scenarios share names them first and waits for **Apply**.

## Release

Releases are built by [the Release workflow](.github/workflows/release.yml). Set `version` in
`package.json`, merge it, then push a tag `v<version>` on that commit; the workflow builds, checks
and attaches the three packages, with the `latest.yml` and `latest-linux.yml` files that installed
copies read to find a newer version. `npm run package` builds the current platform's package into
`out/` locally.
