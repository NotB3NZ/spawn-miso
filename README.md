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
| `spawn-miso --help` | Print the command list |
| `spawn-miso --version` | Print the application version |

Use ↑ and ↓ to move, Enter to select, Escape to return from a details screen, and Ctrl+C to exit. Customize Miso is reserved for milestone 4.2. Set `NO_COLOR=1` for plain text. A non-UTF-8 locale uses ASCII controls.

The CLI starts a detached overlay. Closing the menu or terminal leaves Miso running. The foreground overlay from `npm run dev` shares the same control endpoint, so `spawn-miso stop` also dismisses it. Preview windows run separately.

The controller uses a private runtime record in the user's temporary directory, a Unix domain socket on macOS and Linux, and a named pipe on Windows. Use the same temporary directory across terminals. A fresh endpoint is published for each launch. Startup waits for the first sprite paint and a visible window. Shutdown asks Electron to quit normally. An unreachable endpoint or a timeout returns a nonzero exit code.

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
