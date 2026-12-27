# Miso Spawn

Miso is an orange American Shorthair mix, recreated as an interactive pixel-art desktop companion.

## Installation

**v0.1.0 is the initial testing pre-release.** Distribution is through [GitHub Releases](https://github.com/NotB3NZ/spawn-miso/releases/tag/v0.1.0) only. The terminal launcher bundles Node.js and the desktop app bundles Electron. Installation uses your user account and needs no source checkout or administrator privileges.

- **macOS 13 or later** on Apple Silicon or Intel. The Apple Silicon build ran natively and the Intel build ran through Rosetta. Physical Intel hardware remains unverified. The apps are ad-hoc signed without hardened runtime or notarization. Gatekeeper rejected both local assessments and may block a downloaded copy.
- **Windows 10 or 11 x64 is experimental.** The archive passed static checks. Native installation, terminal integration and desktop behavior remain unverified. The app and installer are unsigned. SmartScreen or PowerShell policy may block installation, launch or maintenance.

If your system blocks the installer or app, stop and follow your organization’s policy. The [acceptance report](ACCEPTANCE.md) covers the test results and [release notes](RELEASE.md) explain the packaging and signing decisions.

**macOS**

```sh
(file=$(mktemp) && trap 'rm -f "$file"' EXIT && curl -fsSL --proto '=https' --proto-redir '=https' https://github.com/NotB3NZ/spawn-miso/releases/download/v0.1.0/install.sh -o "$file" && /bin/sh "$file" --version v0.1.0)
```

**Windows PowerShell 5.1 or later (experimental)**

```powershell
& { $file = Join-Path ([IO.Path]::GetTempPath()) ("miso-" + [guid]::NewGuid() + ".ps1"); try { Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/NotB3NZ/spawn-miso/releases/download/v0.1.0/install.ps1' -OutFile $file -ErrorAction Stop; & $file -Version v0.1.0 } finally { Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue } }
```

Open a new terminal and run `spawn-miso` to open the menu. Use `spawn-miso --version` to check the installed version. On Windows, open PowerShell or Command Prompt from the Start menu so it inherits the updated user PATH.

| Platform | Application files | Registered command |
| --- | --- | --- |
| macOS | `~/.local/share/miso-spawn/current/Miso Spawn.app` | `~/.local/bin/spawn-miso` |
| Windows | `%LOCALAPPDATA%\Programs\Miso Spawn\current\Miso Spawn.exe` | `%LOCALAPPDATA%\Programs\Miso Spawn\bin\spawn-miso.cmd` |

Both commands download the installer from the exact tag and request that same published release. Use `--version vMAJOR.MINOR.PATCH` on macOS or `-Version vMAJOR.MINOR.PATCH` on Windows to select a specific release. Without a tag, the installer looks for the latest stable release. It checks the selected archive against `SHA256SUMS` before switching versions. An existing installation stays at its current version if the requested version is equal or older. A conflicting `spawn-miso` command stops installation.

## Update and uninstall

Choose **Check for updates** or run `spawn-miso update` to check for a newer stable release. If GitHub has no stable release yet, the command reports that and keeps the current installation. To install a newer pre-release, use its version-specific installation command. After validation the launcher stops a running Miso, replaces the application and restarts her. A failed update rolls back to the previous version. Saved preferences stay in the separate configuration directory.

Choose **Uninstall Miso** or run `spawn-miso uninstall`. The menu defaults to **Cancel**. The direct command asks for confirmation and keeps preferences. Use `spawn-miso uninstall --remove-preferences` to also delete `config.json`. Backups and unrelated files are retained. For non-interactive use, explicitly add `--yes` to either uninstall command.

The installed launcher waits for the terminal UI and CLI to exit before changing files. Update and uninstall are available through the installed command. When using an extracted package directly, use its launcher for the desktop and configuration commands.

## Troubleshooting

- If the command is unavailable, start a new terminal. On macOS, check that `~/.local/bin` is in PATH. On Windows, check the user PATH for the Miso Spawn `bin` folder. Use `command -v spawn-miso` or `Get-Command spawn-miso -All` to check for a conflicting command.
- A missing asset or checksum mismatch stops installation before the existing application is replaced. Check the release tag and try again when all assets are available. Keep at least 768 MiB free for staging.
- If a Windows update reports locked files, close other Miso terminals and windows that are using the application folder, then retry. Check `spawn-miso status` for the current state.
- If an installer was interrupted, check that no installation, update, or removal is still running before removing the empty `.miso-install.lock` directory beside the installation root. Retry the installer to restore a missing `current` folder from `previous`. If both folders exist, keep both until you have checked which version runs.

## Local development

Use Node.js 22.12 or newer and npm in the project directory. The development launcher uses the project's Electron installation.

```sh
npm ci
npm run build
node bin/spawn-miso.cjs
```

To expose `spawn-miso` in a macOS or Linux shell, run the following from the project directory. The link stays in your user account. The command check and `ln` without `-f` protect existing commands and files.

```sh
if command -v spawn-miso >/dev/null 2>&1; then
  command -v spawn-miso
else
  mkdir -p "$HOME/.local/bin" &&
    ln -s "$PWD/bin/spawn-miso.cjs" "$HOME/.local/bin/spawn-miso" &&
    export PATH="$HOME/.local/bin:$PATH"
fi
spawn-miso --version
```

For new shells, add `export PATH="$HOME/.local/bin:$PATH"` to your shell's startup file if needed. Run `npm run build` again after changing TypeScript sources.

On Windows, use `node bin/spawn-miso.cjs` directly or create a command for the current PowerShell session from the project directory.

```powershell
if (-not (Get-Command spawn-miso -ErrorAction SilentlyContinue)) {
    $misoLauncher = (Resolve-Path .\bin\spawn-miso.cjs).Path
    function spawn-miso { & node $misoLauncher @args }
}
spawn-miso --version
```

## Commands

| Command | Action |
| --- | --- |
| `spawn-miso` | Open the menu in an interactive terminal or print usage when input or output is redirected |
| `spawn-miso start` | Summon Miso and wait for the overlay to appear |
| `spawn-miso stop` | Dismiss Miso and wait for the overlay to close |
| `spawn-miso status` | Check whether Miso is away, starting, roaming, or stopping |
| `spawn-miso config` | Open Customize Miso or print the current settings when redirected |
| `spawn-miso config show` | Print the validated settings as JSON |
| `spawn-miso config set <key> <value>` | Save one setting |
| `spawn-miso config reset` | Restore all defaults immediately |
| `spawn-miso update` | Check for a newer stable release and update the installed application |
| `spawn-miso uninstall` | Remove the installation after confirmation and keep preferences |
| `spawn-miso uninstall --remove-preferences` | Also remove the saved configuration |
| `spawn-miso --help` | Print the command list |
| `spawn-miso --version` | Print the application version |

Use ↑ and ↓ to move, Enter to select, Escape to return from a details screen, and Ctrl+C to exit. Set `NO_COLOR=1` for plain text. A non-UTF-8 locale uses ASCII controls.

The CLI starts a detached overlay along the bottom of the primary display’s work area. Miso walks between its edges. Hold the pointer near her nose for licking, stroke her back or head, click to start a run, or drag her to pick her up. Closing the menu or terminal leaves Miso running. The foreground overlay from `npm run dev` shares the same control endpoint, so `spawn-miso stop` also dismisses it. Preview windows run separately.

Physical dragging on macOS kept Miso held until release. A simulated Chromium drag lost capture during window expansion when the system cursor reported zero buttons. This is a known limitation of simulated input. Windows mouse capture, taskbar behavior and mixed-DPI displays still need native testing.

The controller keeps a private discovery record in the `run` directory beside `config.json`. Terminals can use different working directories and temporary directories. Each launch publishes a fresh Unix domain socket on macOS and Linux or a randomly named pipe on Windows. For long Unix paths the socket uses `~/.miso-spawn-run` to stay within the OS path limit. An exclusive startup lock serializes discovery and replacement of stale records. Startup waits for the first sprite paint and a visible window. Shutdown asks Electron to quit normally. An unreachable endpoint or a timeout returns a nonzero exit code for lifecycle commands.

## Customize Miso

Choose **Customize Miso** in the main menu or run `spawn-miso config`. Press Enter on a size or speed to see presets and **Custom value**. Type a number, use Backspace to edit, and press Enter to save. Enter toggles an interaction. **Restore defaults** asks for confirmation in the menu. Escape cancels an edit or returns to the previous screen.

The menu and CLI save each edit before asking the running overlay to reload. Electron processes requests in order and reads the latest validated file for each one. The renderer acknowledges the result. The same mechanism applies to **Restore defaults** and `spawn-miso config reset`.

- **Applied immediately** means the renderer accepted the changes. Walking and running keep their current animation and timing.
- **Awaiting a safe transition** means a resize is waiting for a press, carry, or fall to finish, or a disabled interaction is finishing its current cycle. The latest saved size wins. Disabling picking up releases a held Miso into a normal fall.
- **For the next launch** means Miso is away.
- **Live application could not be confirmed** means the file was saved but the overlay did not acknowledge the update. Check `spawn-miso status` and retry the edit if needed.

| Key | Default | Accepted values |
| --- | --- | --- |
| `size` | 108 | 54–216 CSS pixels |
| `walkingSpeed` | 64 | 16–160 CSS pixels per second |
| `runningSpeed` | 192 | 64–320 CSS pixels per second |
| `interactions.licking` | true | true or false |
| `interactions.petting` | true | true or false |
| `interactions.dragging` | true | true or false |
| `interactions.zoomies` | true | true or false |

```sh
spawn-miso config set size 144
spawn-miso config set walkingSpeed 80
spawn-miso config set runningSpeed 240
spawn-miso config set interactions.licking false
spawn-miso config set interactions.dragging true
spawn-miso config show
```

The CLI and Electron share a per-user JSON file.

- macOS uses `~/Library/Application Support/Miso Spawn/config.json`.
- Windows uses `%APPDATA%\Miso Spawn\config.json` with a fallback to `%USERPROFILE%\AppData\Roaming\Miso Spawn\config.json`.
- Linux uses `$XDG_CONFIG_HOME/miso-spawn/config.json` or `~/.config/miso-spawn/config.json`.

For isolated development, set `MISO_CONFIG_DIR` to an absolute directory before launching the CLI or Electron. The file is created on first use. Missing settings use defaults. Invalid settings produce warnings and use their defaults. The first edit of a malformed or invalid file saves a copy as `config.json.backup-<id>`. Individual edits preserve unfamiliar fields.

Writers take a short-lived `config.json.lock` directory and replace the JSON file atomically. The next writer recovers a marked lock only when the operating system confirms that its owner process is gone. The startup lock in `run/startup.lock` uses the same rule. Lock age alone never triggers recovery.

An empty legacy lock, an interrupted marker creation, or a reused process ID can require manual recovery. Close customization menus and confirm no edits or startup commands are in progress. If a lock contains an owner marker, check the process ID at the beginning of its filename in Activity Monitor or Task Manager. Remove only the abandoned lock directory and its marker, then retry. Keep `config.json` and any backups.

## Foreground development and checks

```sh
npm run dev
npm run dev:preview
npm run dev -- --debug-hit --debug-zones
npm run dev:preview -- --debug-hit --debug-zones
npm run typecheck
npm test
```

Stop the foreground process with Ctrl+C. The preview supports the animation inspector with `--debug-zones`. The test suite builds the project and uses a temporary local socket or named pipe to exercise the CLI across processes.

## Standalone packages

Run `npm ci` on the build machine first. Packaging compiles TypeScript and uses Electron Packager. The first build downloads target-specific Electron and Node.js distributions. The build uses the installed Electron version and verifies the official Node.js 24.24.0 LTS archives against pinned SHA-256 hashes. It copies the Node executable and license, the compiled application, the original sprites and anatomy data, and the Electron and Chromium notices. The packaged CLI runs the same JavaScript entry point as development.

| Build command | Output in `release/` |
| --- | --- |
| `npm run package` | All three targets on macOS, Windows x64 on Windows |
| `npm run package:mac` | Apple Silicon and Intel bundles on a Mac |
| `npm run package:mac -- arm64` | Apple Silicon only |
| `npm run package:mac -- x64` | Intel only |
| `npm run package:win` | Windows x64 on macOS or Windows |

The Mac build uses `codesign`, `ditto`, and `tar`. The Windows build requires a ZIP-capable `tar`, such as the one included in modern Windows. The package folders are named `Miso Spawn-darwin-arm64`, `Miso Spawn-darwin-x64`, and `Miso Spawn-win32-x64`. Each has a matching `miso-spawn-<version>-<platform>-<arch>.zip` archive. Build outputs and downloaded Node archives stay in the ignored `release/` directory.

Extract the complete archive and keep its files together. From the extracted folder, run the launcher for your platform. The same commands work from a different directory using a quoted absolute path. These launchers include their own Node.js runtime and need no global Node.js, npm, or Electron installation.

```sh
./spawn-miso
./spawn-miso start
./spawn-miso config show
./spawn-miso stop
```

On Windows, use `.\spawn-miso.cmd` in PowerShell or `spawn-miso.cmd` in Command Prompt. For example, PowerShell accepts `& "C:\My Apps\Miso Spawn-win32-x64\spawn-miso.cmd" status`.

Opening `Miso Spawn.app` or `Miso Spawn.exe` directly also summons the overlay. Use the launcher to manage it. Packaged and development instances share the per-user configuration and discovery directories. A first launch can take longer while the OS verifies the application or Rosetta translates the Intel build.

The macOS CLI uses V8's JIT-free mode for compatibility with Intel translation. The local build uses ad-hoc macOS signatures by default. See [RELEASE.md](RELEASE.md) for the signing options and publication process.
