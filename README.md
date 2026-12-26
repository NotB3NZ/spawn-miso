# Miso Spawn

Miso is an orange American Shorthair mix, recreated as an interactive pixel-art desktop companion.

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
| `spawn-miso --help` | Print the command list |
| `spawn-miso --version` | Print the application version |

Use ↑ and ↓ to move, Enter to select, Escape to return from a details screen, and Ctrl+C to exit. Set `NO_COLOR=1` for plain text. A non-UTF-8 locale uses ASCII controls.

The CLI starts a detached overlay. Closing the menu or terminal leaves Miso running. The foreground overlay from `npm run dev` shares the same control endpoint, so `spawn-miso stop` also dismisses it. Preview windows run separately.

The controller uses a private runtime record in the user's temporary directory, a Unix domain socket on macOS and Linux, and a named pipe on Windows. Use the same temporary directory across terminals. A fresh endpoint is published for each launch. Startup waits for the first sprite paint and a visible window. Shutdown asks Electron to quit normally. An unreachable endpoint or a timeout returns a nonzero exit code.

## Customize Miso

Choose **Customize Miso** in the main menu or run `spawn-miso config`. Press Enter on a size or speed to see presets and **Custom value**. Type a number, use Backspace to edit, and press Enter to save. Enter toggles an interaction. **Restore defaults** asks for confirmation in the menu. Escape cancels an edit or returns to the previous screen.

Each edit is saved immediately. A running overlay keeps the settings it loaded at startup. To apply saved changes, dismiss Miso and summon her again.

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

Writers take a short-lived `config.json.lock` directory and replace the JSON file atomically. If a crash leaves the lock behind, check that no edits are in progress before removing the empty lock directory.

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
