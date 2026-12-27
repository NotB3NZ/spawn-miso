# Preparing a Miso Spawn release

[Miso Spawn v0.1.0](https://github.com/NotB3NZ/spawn-miso/releases/tag/v0.1.0) is the initial public testing pre-release. Distribution is exclusively through GitHub Releases in [NotB3NZ/spawn-miso](https://github.com/NotB3NZ/spawn-miso). GitHub redirects the former repository name `NotB3NZ/miso-spawn` to this repository. There is no Mac App Store distribution.

The supported Mac packages target macOS 13 or later on Apple Silicon and Intel. Apple Silicon ran natively and the x64 build ran through Rosetta. Windows 10 and 11 x64 support is experimental and native Windows testing remains open. Physical macOS dragging held Miso until release. A simulated mouse lost capture during expansion when Chromium reported the actual cursor with no button down. See the [acceptance report](ACCEPTANCE.md) for the test results.

Use the [installation commands](README.md#installation) to download each installer from the exact tag. The `--version` and `-Version` options select a [published release by tag](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag), including a pre-release. The installer rejects drafts and mismatched tags, verifies the archive against `SHA256SUMS` and preserves the existing installation on failure. Without a tag, installers and `spawn-miso update` use the [latest stable release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release). If no stable release is available, an update reports that and keeps the running version. Use `spawn-miso` for the menu, `spawn-miso config` for customization and `spawn-miso uninstall` to remove the app while retaining settings.

## Local build and review

On a Mac with Node.js 24.24.0, run the following from a clean checkout. Use `npm run package:win` on a Windows x64 build host.

```sh
npm ci
npm run typecheck
npm test
npm run package
npm run release:prepare -- v0.1.0 --prerelease
cd release
shasum -a 256 -c SHA256SUMS
```

The preparation step verifies the version and application identifier inside every ZIP. It produces a checksum manifest for the three archives and copies the two installers. The `--prerelease` option sets the flag in the local `latest.json` test fixture. Publish these six assets.

- `miso-spawn-0.1.0-darwin-arm64.zip`
- `miso-spawn-0.1.0-darwin-x64.zip`
- `miso-spawn-0.1.0-win32-x64.zip`
- `SHA256SUMS`, `install.sh`, and `install.ps1`

For local tests, point `MISO_RELEASE_DIR` at an absolute directory containing the archives, `SHA256SUMS`, and `latest.json`. On macOS, use a fresh temporary home for the installation, shell files, preferences and Electron profile. Keep all three variables set in every test shell. For example, from the repository root:

```sh
export MISO_RELEASE_DIR="$PWD/release"
export MISO_TEST_HOME="$(mktemp -d)"
export HOME="$MISO_TEST_HOME"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
export SHELL=/bin/zsh
/bin/sh "$MISO_RELEASE_DIR/install.sh" --version v0.1.0
/bin/zsh -ic 'command -v spawn-miso && spawn-miso --version && spawn-miso start'
/bin/zsh -ic 'spawn-miso status && spawn-miso stop && spawn-miso uninstall --yes'
```

Run the example in a disposable shell and exit it when done. Assigning `HOME` lets the new shell load the fixture’s startup file. On Apple Silicon the installer selects arm64 even from a translated shell. To exercise the x64 build through Rosetta, extract the complete Intel ZIP and run its launcher with `MISO_CONFIG_DIR` set to an absolute directory under the test home.

Use a disposable Windows user profile for native Windows validation. Follow the [Windows transfer and test procedure](WINDOWS-ACCEPTANCE.md) and record results in the [milestone 4.6 acceptance report](ACCEPTANCE.md). Keep the temporary update fixtures and the transfer bundle out of the release.

The [manual GitHub Actions workflow](.github/workflows/prepare-release.yml) builds on macOS and Windows, runs checks, and assembles a review artifact. It uses read-only repository permissions. Publication requires a separate, explicitly authorized action.

## Signing and platform restrictions

For this pre-release, macOS notarization and Windows code signing are deferred. The Mac builds use ad-hoc signatures without hardened runtime. Both passed deep signature verification and Gatekeeper rejected both assessments. The Windows application and installer are unsigned. Gatekeeper, SmartScreen and PowerShell policy may restrict installation or execution. If the operating system blocks the app or installer, stop the test and record the message. Keep normal protections in place. [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) · [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) · [PowerShell policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

The following signing procedures apply to future signed builds.

**macOS.** On an authorized signing machine, set `MISO_MAC_SIGNING_IDENTITY` to the Developer ID Application identity and rebuild both architectures with `npm run package:mac`. This enables hardened runtime signing. Verify each app with `codesign --verify --deep --strict --verbose=2`. Using an approved Keychain profile, submit a ZIP of each signed app with `xcrun notarytool submit APP.zip --keychain-profile PROFILE --wait`. After acceptance, run `xcrun stapler staple APP.app`, `xcrun stapler validate APP.app`, and `spctl --assess --type execute --verbose APP.app`. Recreate each distribution ZIP from the complete package folder using `ditto -c -k --keepParent FOLDER ARCHIVE.zip`. [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) · [Electron signing](https://www.electronjs.org/docs/latest/tutorial/code-signing)

**Windows.** Use an authorized Authenticode signing identity and a trusted RFC 3161 timestamp service. Sign `Miso Spawn.exe` and `install.ps1` with SHA-256 and verify with `signtool verify /pa /v`. For example, with the approved certificate thumbprint and timestamp URL supplied by the signing environment:

```powershell
signtool sign /sha1 $env:MISO_CERT_THUMBPRINT /fd SHA256 /tr $env:MISO_TIMESTAMP_URL /td SHA256 'release\Miso Spawn-win32-x64\Miso Spawn.exe'
signtool verify /pa /v 'release\Miso Spawn-win32-x64\Miso Spawn.exe'
signtool sign /sha1 $env:MISO_CERT_THUMBPRINT /fd SHA256 /tr $env:MISO_TIMESTAMP_URL /td SHA256 'install\install.ps1'
signtool verify /pa /v 'install\install.ps1'
Copy-Item 'install\install.ps1' 'release\Miso Spawn-win32-x64\install.ps1' -Force
```

Include the signed PowerShell script in the Windows package and as the standalone release asset. Recreate the Windows ZIP with `tar --format=zip -cf release/miso-spawn-0.1.0-win32-x64.zip -C release "Miso Spawn-win32-x64"`. [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)

After all signing and archive changes, rerun `npm run release:prepare -- v0.1.0` and verify the checksums. The preparation command copies the installer scripts from `install/`, so ensure the reviewed signed PowerShell script is the one copied into the release. Verify signatures and checksums on the final assets. Checksums detect damaged or mismatched downloads. Publisher identity depends on the signatures and a trusted publication channel.

## Publication and verification

Check the remote, release commit and tag before publishing. Create the release as a draft with the pre-release flag, upload the six assets, compare the remote sizes and SHA-256 digests, then publish as a pre-release. Keep the fixture, transfer folder and build cache local. Use a new version for later builds. Verify the public tag, both installer URLs and all three archive checksums after publication. [GitHub release management](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
