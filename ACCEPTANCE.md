# Miso Spawn v0.1.0 • Milestone 4.6 acceptance report

**27 December 2026. Initial testing pre-release.** The build, type checks, 121 tests and three archive checks passed. The release is distributed through [GitHub Releases](https://github.com/NotB3NZ/spawn-miso/releases/tag/v0.1.0) only. macOS 13 or later is supported on Apple Silicon and Intel. Windows 10 or 11 x64 is experimental. Native Windows execution remains unverified. macOS notarization and Windows signing are deferred for this pre-release.

The test host was an Apple Silicon Mac running macOS 26.5.2 (25F84). The primary display was 1470 × 956 logical pixels at 2× scale. The visible work area was 1470 × 860 with a top offset of 33 and bottom inset of 63. The Intel package ran through Rosetta on this Mac. The host had a pre-existing Miso profile and an Intel app running from the extracted release folder at the start.

The installers ran as the logged-in user without elevation. Fresh temporary homes isolated shell files, preferences, sockets and Electron profiles. The personal configuration SHA-256 matched before and after testing. The original extracted Intel folder remains at `release/Miso Spawn-darwin-x64` because it was in use at the start. Use the rebuilt ZIP or `release/acceptance/Miso Spawn-darwin-x64` for the candidate.

**Evidence.** Native CLI checks used the packaged executable and a new zsh process. The TUI used a pseudo-terminal with scripted keys. Desktop simulation used an isolated Electron 45.8.2 test app with the compiled application, original sprites and an external test harness. Chromium mouse events, simulated cursor samples and a separate DOM capture simulation are identified below. The harness stayed outside the release. The user separately tested physical dragging on macOS and reported no premature release.

## Build and archive integrity

The original three archives matched their manifest. The tagged installers required rebuilding all three targets. The following SHA-256 values identify the pre-release archives in `release/`.

| Archive | SHA-256 |
| --- | --- |
| `miso-spawn-0.1.0-darwin-arm64.zip` | 254f64007b27ee90eaf5b17a67c961eacef9204d29a4ac9eb53d0fd0b388f8be |
| `miso-spawn-0.1.0-darwin-x64.zip` | dc4818a7e3d34bea49395fc1123bf9d72d1dbf7c0ffed4f943153fd1a38b0fd1 |
| `miso-spawn-0.1.0-win32-x64.zip` | 50f67e31da82ffb50b2463356ceba126de41b1601e7d518d59abbe2b17a802b5 |

| Test case | Platform and method | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Build and type checking | macOS, automated | TypeScript compiles and checks cleanly | `npm run build` and `npm run typecheck` succeeded with Node 24.24.0 | Pass |
| Complete suite | macOS, automated | All tests pass | `npm test` passed 121 of 121. The two new tests cover explicit pre-release selection and an absent stable release | Pass |
| Release preparation | All targets, automated | Pre-release v0.1.0 and three matching ZIPs | `npm run release:prepare -- v0.1.0 --prerelease` produced the manifest and copied both installers. `shasum -a 256 -c SHA256SUMS` passed all three | Pass |
| Archive layout | All targets, static | Safe paths and intact files | All ZIP CRCs passed. One expected top-level folder per package. Windows paths and attributes passed a static check against the installer rules | Pass |
| Version and identity | All targets, static | 0.1.0 and `com.misospawn.desktop` | All manifests matched. Mac bundle versions and Windows PE product and file versions matched. Mac minimum OS is 13.0 | Pass |
| Architecture | Both Macs, static | Matching app, Node and Electron framework | Mach-O arm64 and x86_64 headers matched their respective targets | Pass |
| Architecture | Windows, static | x64 GUI app and console runtime | Both PE headers identified AMD64. The application is a GUI executable and Node is a console executable | Pass |
| Runtime contents | All targets, static | Bundled Electron 45.8.2 and Node 24.24.0 with licenses | Electron version files, cached distribution hashes, framework helpers or Windows DLLs, resources, locales and licenses checked. Both Mac CLIs reported their architecture and version. Windows Node version came from PE metadata | Pass |
| App contents | All targets, static | Complete compiled app and unchanged sprites | All 20 production JavaScript files, CLI entry point, HTML, PNG, atlas and interaction metadata matched source or build output byte for byte. The original PNG SHA-256 was `c039fd54f193ad81de2fc998f7c90978d8832e8f53acfa5d85c2a27d913bfab1` | Pass |
| Installer names and layout | All targets, static and macOS CLI | Exact published tag, file names and launchers | The v0.1.0 pre-release fixture selected the correct Mac ZIP. Both standalone scripts matched their packaged copies. Windows target and launcher paths matched the archive | Pass |
| Explicit selection | macOS, native CLI | Install a tagged pre-release and launch from a new terminal | `install.sh --version v0.1.0` installed the rebuilt package. A fresh zsh found `spawn-miso`, started the overlay, applied a live size change, stopped and uninstalled | Pass |
| Explicit selection | PowerShell 7.7.1 on macOS, simulated Windows launcher | Select the requested pre-release, reject drafts and mismatched tags, verify the package | The PowerShell parser and selection checks passed. The script checked the hash, extracted the Windows ZIP and verified the inventory with the launcher version mocked | Pass |
| No stable release | macOS, automated | An update with no stable release keeps the installed version | A simulated 404 returned success with an explanatory message. A missing requested tag and a service failure remained errors | Pass |
| Release workflow | Local review | Reviewable artifacts with no publication step | Manual workflow uses read-only repository access, checks the tag, builds on Mac and Windows, and assembles three ZIPs, a manifest and two scripts on Linux. Hosted execution remains unverified | Pass |
| Instructions | Local review | Document supported platforms, usage and limitations | README and RELEASE cover macOS 13+, Windows 10/11 x64, CLI commands and settings, local testing, primary-display scope and signing. Windows transfer steps are separate | Pass |

## macOS installation and lifecycle

| Test case | Platform and method | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Fresh installation | Apple Silicon, native CLI | Install under the user home without administrator privileges | Local fixture installed in the temporary home and registered a symlink and one zsh startup entry | Pass |
| New terminal and bundled CLI | Apple Silicon, zsh | Command resolves with Node absent from PATH | New interactive zsh found the registered launcher. `command -v node` returned no path. Version, settings and desktop commands worked | Pass |
| Translated shell | Apple Silicon, Rosetta shell | Installer chooses the native package | Running the installer through `arch -x86_64` selected arm64 | Pass |
| Intel package | Apple Silicon, Rosetta | Extracted x64 launcher operates with bundled Node | Node reported x64 v24.24.0. The Intel app reached roaming, accepted live changes and stopped | Pass |
| Physical Intel Mac | Intel hardware | Install and run the x64 package natively | Only the translated execution path was available | Unverified |
| Menu navigation | Apple Silicon, pseudo-terminal | Arrows, Enter, Escape, customization and cancellation work | Navigated both directions, viewed commands and About, set a preset, toggled licking, cancelled removal, dismissed and exited | Pass |
| Terminal closure | Apple Silicon, pseudo-terminal | Overlay survives loss of its terminal | Closed the PTY while the menu was open. Another shell reported roaming with saved values intact | Pass |
| Single instance | Apple Silicon, native CLI | Repeat start and a second direct launch leave one instance in the test profile | Repeated start reported already roaming. A second executable invocation exited and the original test lock remained | Pass |
| Live and persistent settings | Apple Silicon, CLI and menu | Immediate feedback and retained values | Changes to size, speed and all four toggles were acknowledged. Reset applied live. Reinstall preserved the exact configuration hash | Pass |
| Same-version update | Apple Silicon, CLI and pseudo-terminal | Report up to date and release the lock | Menu and CLI reported up to date. Closing the PTY after the message left no staging directory or lock. Subsequent uninstall succeeded | Pass |
| Invalid update | Apple Silicon, local fixture | Reject a bad hash before stopping Miso | Wrong SHA-256 rejected. The older test version stayed roaming with the saved settings | Pass |
| Running update | Apple Silicon, local fixture | Stop, replace, restart, retain preferences | A temporary 0.0.9 build upgraded to 0.1.0. The process changed, status returned roaming and saved size and interaction settings survived | Pass |
| Default removal and reinstall | Apple Silicon, native CLI | Remove command and owned PATH entry, preserve preferences | Installation and launcher disappeared. The configuration hash matched after reinstall. Miso started with the saved settings | Pass |
| Purge | Apple Silicon, native CLI | Remove a running test app and its configuration | Uninstall stopped the overlay and removed the test installation and config | Pass |
| Shutdown confirmation | Apple Silicon and Rosetta, native CLI | Acknowledge shutdown and confirm away | The Apple Silicon menu dismissed Miso. The final Intel ZIP completed five start, live size change, stop and status cycles through Rosetta. Each ended away | Pass |

## Defects and regression coverage

| Case | Initial observation | Correction and verification | Status |
| --- | --- | --- | --- |
| Fixture isolation | A separate test home shared the personal Electron lock, causing a startup timeout | Set a private Electron profile before acquiring the lock. The new test checks ordering and the native launch used an independent profile | Pass |
| Initial overlay bounds | A message during image loading raised a temporal initialization error | Initialized the bounds state before the asynchronous load. The renderer fixture now delivers bounds before metadata resolves | Pass |
| Terminal hangup during maintenance | Closing the terminal after the update message stranded the installer lock | Protected cleanup from further interruption. A focused test injects SIGHUP during stage removal. A fresh PTY run and subsequent uninstall passed | Pass |
| Shutdown timing | Rosetta intermittently reported an invalid response after a stop acknowledgement. A trace showed an empty status reply while the discovery record still existed | Acknowledged shutdowns now retry an empty poll within the existing five-second deadline. The regression covers two empty polls and a silent live endpoint. Ordinary status still rejects a silent live endpoint | Pass |

## Desktop behavior and integration

| Test case | Platform and method | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Pacing and edge turns | Apple Silicon, Electron | Walk and reverse at both edges | At size 216 and speed 160 the first walking samples after reversal were x=1245.8 and x=8.9, with opposite facings | Pass |
| Cursor licking | Apple Silicon, simulated Chromium input | Continue while the pointer is stationary near the nose | Three complete six-frame cycles and part of a fourth were recorded | Pass |
| Petting and scratches | Apple Silicon, simulated Chromium input | Reversing strokes trigger the petted animation | Head and back strokes both reached the petted frames | Pass |
| Click-triggered running | Apple Silicon, simulated Chromium input | A short click starts a run | An 80 ms press and release triggered the run animation | Pass |
| Priorities and individual toggles | Automated behavior and renderer tests | Pick-up overrides other gestures. Each setting works independently | Tests covered investigation, licking, petting, running and drag precedence. Live disabling of all four interactions left the overlay walking and passing input through | Pass |
| Size limits and live resize | Apple Silicon, native CLI and window bounds | Resize during pacing while keeping the floor fixed | Native overlay heights of 54, 144 and 216 all ended at y=893. The renderer retained the horizontal center in the automated checks | Pass |
| Pick-up and release | Apple Silicon, simulated DOM input and capture | Pick up from different regions, fall and land | Body, head, tail, paws and back all entered held frames. Releases at five heights produced descending motion, idle landing and strip restoration | Pass |
| Long stationary hold | Apple Silicon, simulated DOM input and capture | Remain held for over one minute and defer resizing | Held for 62.131 seconds with all six held frames. Size 108 remained until landing, then the requested 216 applied | Pass |
| Pointer capture across expansion | Apple Silicon, simulated Chromium input | Maintain actual capture through window resize | Capture began, then a system mouse move with zero buttons caused lost capture during expansion. The simulator could not keep the physical button down | Fail |
| Physical dragging | macOS, user-operated mouse | Keep Miso held until the button is released | The user reported no premature release while dragging | Pass |
| Physical click-through | macOS, hand-operated | Restore pass-through after release | The DOM simulation restored the routing flag. Physical pass-through remains unverified | Unverified |
| File drag | Apple Silicon, simulated Chromium input | Yield input when a file enters and restore hit testing afterwards | A temporary text file triggered drag entry. The overlay yielded and restored hit testing on later movement. Native drop delivery remains open | Pass |
| Outside press | Automated renderer input | A button held outside the sprite must pass through | Simulated outside presses stayed click-through until release or departure | Pass |
| Text selection, window resize, file drop and outside holds | macOS, hand-operated | The underlying app retains the gesture | No physical interaction with the underlying apps was observed | Unverified |
| Primary-display bounds | Apple Silicon, native window geometry | Respect the visible area and Dock | The strip spanned the primary work area and ended above the bottom inset. Expansion matched the 1470 × 860 work area | Pass |
| Changed bounds and scale | Automated Electron window tests | Recalculate geometry on display and scale events | Simulated display addition, removal, work-area changes and same-bounds scale changes passed | Pass |
| Physical scaling, mixed DPI and Dock changes | macOS, hand-operated | Stay on the primary work area during display changes | One 2× display was available. No physical display or Dock changes were tested | Unverified |

## Native Windows x64

The Windows package was built on macOS. No Windows x64 desktop was available. Use the [transfer and execution guide](WINDOWS-ACCEPTANCE.md) with the prepared `release/acceptance/windows-x64` folder. Record observations on the native host.

| Test case | Platform | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Installation and registry PATH | Windows x64 | Standard-user PowerShell installation and one user PATH entry | Static archive and script checks only | Unverified |
| Fresh PowerShell and Command Prompt | Windows x64 | Find one launcher and use bundled Node without a global runtime | No native shell run | Unverified |
| Interactive menu | Windows x64 | Navigate, edit, confirm and cancel in both terminals | No native terminal input | Unverified |
| Lifecycle and settings | Windows x64 | Background survival, one instance, live settings and graceful shutdown | No native desktop run | Unverified |
| Update and file locking | Windows x64 | Replace a running app, reject a bad hash, recover after a locked file | Prepared candidate and older test fixture | Unverified |
| Removal and reinstall | Windows x64 | Restore PATH, retain preferences by default, purge on request | No registry or filesystem run | Unverified |
| Desktop interactions and integration | Windows x64 | All physical desktop checks below, including taskbar and mixed DPI | No native display or input run | Unverified |

## Pointer capture follow-up

The simulation ran on the same Apple Silicon Mac. The Windows x64 desktop remained unavailable. The physical macOS observation is recorded separately from the automated and simulated checks.

| Test case | Platform and method | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Drag and release | macOS, automated renderer and window fixtures | Keep capture during expansion, then release and land | Bounds changes preserved the simulated hold, including a 120-second virtual hold. Lost capture and zero-button motion both ended the grab | Pass |
| Expand from the desktop strip | macOS, Electron 45.8.2 simulated Chromium mouse, two trials | Stay held until the scripted release | Both trials acquired capture and expanded from 108 to 860 logical pixels. Immediately after resize, `lostpointercapture` reported zero buttons at the system cursor position before the scripted release | Fail |
| Fixed-bounds control | macOS, same simulated input with the test harness suppressing the native resize | Keep capture until release | Capture survived the upward motion and a second movement. The scripted pointer-up ended the grab | Pass |
| Physical mouse and taskbar | Windows x64, hand-operated | Stay held through expansion, land on release, preserve selective click-through | No Windows desktop or physical mouse input was available | Unverified |

The simulated press moved from screen position (735, 863) to (735, 845). During expansion Chromium reported the real cursor near (709, 558), where the physical button was up. The renderer ended the grab when capture was lost. The user’s physical macOS drag stayed held until release. The simulated capture loss remains a testing limitation. The [Windows guide](WINDOWS-ACCEPTANCE.md#pointer-capture-and-taskbar) gives the reproduction steps and evidence to record.

## Signing and protection

| Test case | Platform | Expected behavior | Observed behavior | Status |
| --- | --- | --- | --- | --- |
| Local signatures | Both Mac packages | Intact ad-hoc signatures | `codesign --verify --deep --strict` passed both extracted apps. Flags were `0x2(adhoc)` with no Team ID | Pass |
| Hardened runtime and notarization | Both Mac packages | Distribution signing, hardened runtime, accepted and stapled notarization | Local builds used ad-hoc signing without hardened runtime or notarization | Fail |
| Gatekeeper | Both Mac packages | `spctl --assess --type execute` accepts the app | Both assessments returned rejected, exit 3. Locally built copies launched from the CLI. Downloaded launch behavior remains unverified | Fail |
| Authenticode | Windows x64 | Trusted, timestamped app and installer | The app PE certificate table was empty. The PowerShell installer carried no signature block. The bundled Node binary has a separate certificate table | Fail |
| SmartScreen, PowerShell execution policy | Windows x64 | Observe first launch and installer behavior under normal policy | No Windows host was available to observe warnings or restrictions | Unverified |

The initial sandbox prevented Electron startup and blocked local socket tests. Running those tests with desktop and local socket access resolved the environment restriction. There were no changes to Gatekeeper, SmartScreen or execution policies. Distribution references include [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution), [Electron signing](https://www.electronjs.org/docs/latest/tutorial/code-signing), [Microsoft SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) and [PowerShell policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1).

## Physical desktop checks

Run on each native desktop with a disposable profile. Record OS, display arrangement, scale, input device, observed behavior and pass, fail or unverified for each step.

1. Start Miso and set `walkingSpeed` to 160. Watch both edge turns. Hold the cursor near the nose for three lick cycles. Stroke the back horizontally and scratch the head in both directions.
2. Pick up from the head, back, body, paws and tail. Hold the physical button still for at least 65 seconds. Move across the expanded overlay, then release near the top, middle and bottom. Check that the sprite falls, lands, resumes pacing and returns to the strip.
3. Click briefly to run. Drag during a lick, stroke and run. Disable each interaction individually with `spawn-miso config set interactions.KEY false`, using `licking`, `petting`, `dragging` and `zoomies`. Verify the other interactions still work, then restore the toggle.
4. Set size to 54 and 216 during pacing. While carrying, have a second terminal issue `spawn-miso config set size 108`. Check deferred feedback, the original size during the hold and the new size after landing. Repeat with dragging disabled during the hold.
5. Create two temporary folders and a disposable text file. Drag it from one folder through an opaque sprite pixel to the other. Verify the destination receives the file. Select text in a scratch editor and resize its window through the overlay. Start each hold outside the sprite. Check pass-through after a release, cancelled drag and window resize. Remove only the temporary files.
6. Move the Dock or taskbar where the OS supports it. Test auto-hide, a physical resolution and scale change, and a second display with a different scale. Change the primary display and disconnect the second screen. Check floor alignment, cursor mapping and capture during resizing. Restore the original display settings.

## Remaining verification

1. Run the [native Windows guide](WINDOWS-ACCEPTANCE.md) and physical checks, including the PowerShell and Command Prompt launchers, PATH, updates during execution, taskbar placement and mouse capture. Record SmartScreen and execution policy behavior.
2. Repeat Intel testing on Intel hardware and check display changes, mixed DPI and physical click-through. Record any restrictions on downloaded applications.
3. For a future signed release, follow [RELEASE.md](RELEASE.md) for Developer ID signing, notarization, stapling and Windows Authenticode. Retest the signed downloads on clean machines with normal protections.
