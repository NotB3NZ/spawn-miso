# Miso Spawn ₍⸍⸌̣ʷ̣̫⸍̣⸌₎

Project dedicated to my beloved girlfriend. This project is an interactive pixel-art desktop companion inspired by her cat, Miso.

<p align="center">
  <img src="assets/readme/showcase.gif" alt="Miso walks across the desktop, pauses at the edge, and turns back." width="596">
</p>

## Overview

Miso roams along the bottom of your desktop, keeps you company while you work, and responds to your mouse. Summon her from your terminal and interact with her directly on your screen.

- Watch Miso walk and run across your desktop.
- Hold your pointer near her nose to let her lick it.
- Pet her by stroking her head or back.
- Click to start a run, or drag her to pick her up.
- Customize her size, walking speed, running speed, and interactions.
- Keep Miso running even after closing the terminal.

| Petting | Picking up | Zoomies |
| :---: | :---: | :---: |
| <img src="assets/readme/petting.gif" alt="Miso closes her eyes and swishes her tail during a head scratch." width="240"> | <img src="assets/readme/dragging.gif" alt="Miso dangles as she is lifted and carried, then falls and lands on her paws." width="240"> | <img src="assets/readme/zoomies.gif" alt="Miso runs across the desktop after a click, then sits down." width="240"> |
| Stroke her head or back. | Drag her, then let go. | Click her to start a run. |

**Current release:** [v0.1.0 — public testing pre-release](https://github.com/NotB3NZ/spawn-miso/releases/tag/v0.1.0)

## Stack

| Technology | Purpose |
| --- | --- |
| TypeScript | Desktop application logic and behavior |
| Electron | Desktop overlay and application runtime |
| JavaScript / Node.js | Command-line interface and terminal menu (bundled Node.js 24.24.0 LTS) |
| HTML | Application rendering |
| Shell / PowerShell / Batch | Cross-platform installation and launch scripts |
| Electron Packager | Standalone Windows and macOS packages |
| GitHub Releases | Distribution and updates |
| SHA-256 | Package integrity verification |

Miso Spawn is self-contained. End users do not need to install Node.js, npm, Electron, Homebrew, Winget, or Scoop.

## Commands

After installing, run `spawn-miso` to open the interactive terminal menu.

<p align="center">
  <img src="assets/readme/terminal-menu.png" alt="The spawn-miso terminal menu with Summon Miso selected and options for customization, updates, and removal." width="480">
</p>

| Command | Description |
| --- | --- |
| `spawn-miso` | Open the interactive menu |
| `spawn-miso start` | Summon Miso |
| `spawn-miso stop` | Dismiss Miso |
| `spawn-miso status` | Check whether Miso is running |
| `spawn-miso config` | Open the customization menu |
| `spawn-miso config show` | Display the current settings as JSON |
| `spawn-miso config set <key> <value>` | Change a setting |
| `spawn-miso config reset` | Restore all default settings |
| `spawn-miso update` | Check for a newer stable release |
| `spawn-miso uninstall` | Uninstall Miso while keeping preferences |
| `spawn-miso uninstall --remove-preferences` | Uninstall Miso and delete saved preferences |
| `spawn-miso --help` | Show available commands |
| `spawn-miso --version` | Show the installed version |

**Menu controls:** Use the up/down arrow keys to navigate, Enter to select, Esc to go back, and Ctrl+C to exit. Set `NO_COLOR=1` for plain text. Closing the menu does not dismiss Miso.

## How to Install

Miso Spawn is distributed directly through [GitHub Releases](https://github.com/NotB3NZ/spawn-miso/releases). Installation is per-user and requires no administrator privileges or source checkout.

The commands below install the exact **v0.1.0** pre-release. Keep at least 768 MiB of free disk space for installation staging.

### Windows

**Requirements:** Windows 10 or 11 (x64), PowerShell 5.1 or later.

1. Open PowerShell (no administrator privileges required).
2. On your personal or otherwise authorized computer, paste and run the following command:

```powershell
& { $file = Join-Path ([IO.Path]::GetTempPath()) ("miso-" + [guid]::NewGuid() + ".ps1"); try { Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/NotB3NZ/spawn-miso/releases/download/v0.1.0/install.ps1' -OutFile $file -ErrorAction Stop; & $file -Version v0.1.0 } finally { Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue } }
```

2. In chase the command above does not work, run this command:

```powershell
& {
    $file = Join-Path ([IO.Path]::GetTempPath()) ("miso-" + [guid]::NewGuid() + ".ps1")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/NotB3NZ/spawn-miso/releases/download/v0.1.0/install.ps1' -OutFile $file -ErrorAction Stop

        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash -ne '8420d605a7c46a8e1564739085a986880d11378a985715990e6d9455df88c5af') {
            throw "Installer checksum mismatch."
        }

        powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file -Version v0.1.0
        if ($LASTEXITCODE -ne 0) {
            throw "Installer exited with code $LASTEXITCODE."
        }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
}
```

This command verifies the installer against the published v0.1.0 SHA-256 checksum before running it. It uses a separate PowerShell process with a temporary execution policy to accommodate the unsigned installer, without permanently changing your system's execution policy. If your organization enforces a policy that prevents installation, stop and follow that policy.

3. Open a new PowerShell or Command Prompt window from the Start menu and run:

```powershell
spawn-miso
```

> **Experimental:** The Windows package passed static checks. Initial public testing encountered a PowerShell execution policy error before the installer could run. The revised installation command above addresses that error, but its success on native Windows has not yet been confirmed. PATH registration, desktop behavior, updates, and removal remain unverified. The app and installer are unsigned; SmartScreen or enforced security policies may still block them.

### macOS

**Requirements:** macOS 13 or later, Apple Silicon (ARM64) or Intel (x64).

1. Open Terminal.
2. Paste and run the following command:

```bash
(file=$(mktemp) && trap 'rm -f "$file"' EXIT && curl -fsSL --proto '=https' --proto-redir '=https' https://github.com/NotB3NZ/spawn-miso/releases/download/v0.1.0/install.sh -o "$file" && /bin/sh "$file" --version v0.1.0)
```

3. Open a new Terminal window and run:

```bash
spawn-miso
```

> **Testing status:** Apple Silicon installation was tested natively. The Intel build ran through Rosetta, but physical Intel hardware remains unverified. Both builds use ad-hoc signatures without notarization or hardened runtime; Gatekeeper may block downloaded copies.

### Verify installation

Run `spawn-miso --version` to confirm that v0.1.0 is installed, then `spawn-miso start` to summon Miso.

If your system blocks the installer or app, stop and follow your organization's security policy. See [release information](RELEASE.md) and the [acceptance report](ACCEPTANCE.md) for details.

## Customize Miso

Select **Customize Miso** from the terminal menu or run `spawn-miso config`. Choose a preset or enter a custom value for size and speed; use Enter to toggle an interaction. Settings are saved between sessions and can be applied while Miso is running, although some changes may wait for a safe animation transition.

| Setting | Default | Accepted values |
| --- | --- | --- |
| `size` | 108 | 54–216 CSS pixels |
| `walkingSpeed` | 64 | 16–160 CSS pixels/second |
| `runningSpeed` | 192 | 64–320 CSS pixels/second |
| `interactions.licking` | `true` | `true` / `false` |
| `interactions.petting` | `true` | `true` / `false` |
| `interactions.dragging` | `true` | `true` / `false` |
| `interactions.zoomies` | `true` | `true` / `false` |

Example:

```bash
spawn-miso config set size 144
spawn-miso config set walkingSpeed 80
spawn-miso config set interactions.licking false
spawn-miso config show
```

Preferences are stored separately from the application:

- **Windows:** `%APPDATA%\Miso Spawn\config.json` (fallback: `%USERPROFILE%\AppData\Roaming\Miso Spawn\config.json`).
- **macOS:** `~/Library/Application Support/Miso Spawn/config.json`.

## Updating and Uninstalling

### Update

```bash
spawn-miso update
```

The updater checks for newer **stable** releases. If no newer stable release exists, it keeps your current installation. To install a newer pre-release, use its version-specific installation command.

The installer checks the downloaded archive against the release's `SHA256SUMS` before replacing the application. Updates preserve preferences and roll back to the previous version if the update fails.

### Uninstall

```bash
spawn-miso uninstall
```

Uninstallation asks for confirmation and keeps your preferences. To remove saved configuration as well:

```bash
spawn-miso uninstall --remove-preferences
```

For non-interactive uninstallation, explicitly add `--yes`. Backups and unrelated files are retained.

## Troubleshooting and Known Limitations

- **Command not found:** Open a new terminal. On Windows, launch it from the Start menu and check `Get-Command spawn-miso -All`. On macOS, check `command -v spawn-miso` and that `~/.local/bin` is on your PATH.
- **Missing or mismatched release asset:** The installer stops without replacing an existing installation. Check the exact release tag and available assets before retrying.
- **Windows scripts are disabled (PSSecurityException):** Use the checksum-verified Windows installation command above on an authorized computer. Run `Get-ExecutionPolicy -List` to inspect effective policy settings. Do not permanently change execution policies or bypass organization-enforced restrictions. See [Microsoft's execution policy documentation](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1).
- **Windows locked files:** Close other Miso terminals and windows using the application directory and retry. Check `spawn-miso status`.
- **Dragging:** Physical dragging on macOS passed; a simulated Chromium drag lost capture when the system reported zero pressed mouse buttons. Native Windows mouse capture, taskbar behavior, and mixed-DPI displays remain unverified.
- **OS security prompts or blocks:** The pre-release is not fully signed or notarized. Follow your system and organization's security policy.

See the [acceptance report](ACCEPTANCE.md), [Windows verification guide](WINDOWS-ACCEPTANCE.md), and [release information](RELEASE.md) for detailed verification results and packaging limitations.

## Local Development

For developers working from source, use **Node.js 22.12 or later** and npm.

```bash
git clone https://github.com/NotB3NZ/spawn-miso.git
cd spawn-miso
npm ci
npm run build
node bin/spawn-miso.cjs
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the foreground desktop overlay |
| `npm run dev:preview` | Open the animation preview |
| `npm run dev -- --debug-hit --debug-zones` | Show interaction debugging |
| `npm run dev:preview -- --debug-hit --debug-zones` | Inspect preview animations and interaction zones |
| `npm run typecheck` | Check TypeScript types |
| `npm test` | Build and run automated tests |

### Build standalone packages

Run `npm ci` before packaging. The build compiles TypeScript, bundles Electron and Node.js, and creates target-specific ZIP archives in `release/`.

| Command | Target |
| --- | --- |
| `npm run package` | All supported targets on macOS; Windows x64 on Windows |
| `npm run package:mac` | macOS ARM64 and x64 (on a Mac) |
| `npm run package:mac -- arm64` | macOS ARM64 only |
| `npm run package:mac -- x64` | macOS x64 only |
| `npm run package:win` | Windows x64 (on macOS or Windows) |

Extract the full archive and run `./spawn-miso` on macOS or `.\spawn-miso.cmd` in Windows PowerShell. These launchers include their own Node.js runtime.

See the [v0.1.0 technical README](https://github.com/NotB3NZ/spawn-miso/blob/v0.1.0/README.md) for complete source-development shortcuts, installation paths, IPC details, configuration recovery, and portable packaging instructions. See [RELEASE.md](RELEASE.md) for signing and release procedures.

## Project Status and Feedback

Miso Spawn v0.1.0 is the initial public testing pre-release. Build and type checks passed, and all 121 automated tests passed for this release. Native Windows verification is still pending.

Found a bug or have a suggestion? [Open an issue](https://github.com/NotB3NZ/spawn-miso/issues) and include your operating system, Miso Spawn version, and steps to reproduce it.
