# Mercury Device Farm (macOS)


Mercury is a browser-based real-device lab for Android and iOS.
This project is optimized for **macOS** because iOS automation requires Xcode tooling on host.

**Website:** [mercury-farm-brand.netlify.app](https://mercury-farm-brand.netlify.app/#top)

Logo: 
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/4a0ada3e-a56f-40c3-93e1-37306cbb1e41" />

Login Page: 
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/e4f7de0b-0cc7-40fa-9da5-a747b899bc11" />

Devices Page:
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/c3350673-3c2d-4643-a3be-e99c221b968f" />

Remote Controller For Android Page: 
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/0bcef877-8562-4bb2-aecc-c551098591cf" />

Remote Controller For iOS Page: 
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/71f660c3-7d50-4d08-b3b1-2b7768aa0c80" />

Settings Page: 
<img width="2036" height="1086" alt="image" src="https://github.com/user-attachments/assets/6ff69427-306e-4b6d-8862-c26a35ba3076" />

---

## Demo Video

[![Mercury Device Farm Demo](https://img.youtube.com/vi/ZHmtFVSZbqM/maxresdefault.jpg)](https://www.youtube.com/watch?v=ZHmtFVSZbqM)

---

## Quick Start (GitHub Release)

Public users do **not** need to clone this repository. A GitHub Release provides
the macOS launcher, Docker Compose files, and the host-side iOS provider. The
matching GHCR image contains all backend services and the compiled web UI.

Run every command below **in Terminal on the Mac that the devices are plugged
into**, as the logged-in user (not with `sudo`). Commands that need
administrator rights ask for your macOS password themselves.

### 1) Install the prerequisites

Install [Homebrew](https://brew.sh/) if `brew --version` fails, then:

```bash
brew install --cask docker
brew install --cask android-platform-tools
open -a Docker        # wait until Docker Desktop says it is running
```

**For iOS (skip for Android-only hosts):**

1. Install the full **Xcode** from the App Store (the Command Line Tools alone
   cannot build WebDriverAgent), open it once and let it install its components.
2. Select it and accept its license:

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   xcodebuild -runFirstLaunch
   ```

3. In **Xcode → Settings → Accounts**, add the Apple ID of the team that signs
   WebDriverAgent (a free Apple ID works for a few devices).
4. If a device runs an iOS version that Xcode does not have yet, install it in
   **Xcode → Settings → Components**.
5. Install the host tools:

   ```bash
   brew install node libimobiledevice usbmuxd
   ```

### 2) Install Mercury

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
```

For Android-only installations, skip the host iOS dependencies:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --android-only
```

The installer verifies the release archive checksum, installs it under
`~/.mercury-farm`, and pins the Docker image by its immutable release digest.
npm deprecation warnings from transitive dependencies are expected and harmless.

### 3) Start the Mercury services

```bash
~/.mercury-farm/mercury up
```

The first run can take several minutes because Docker pulls the Mercury image.
Progress lines like `[+] pull x/y` are expected. The command ends with
`Mercury is running at https://<address>`.

### 4) Set up iOS (skip for Android-only hosts)

**a) Prepare every iPhone/iPad once.** Connect it with a data cable, unlock it
and tap **Trust** on *Trust This Computer?*. Open **Xcode → Window → Devices and
Simulators** once so Xcode pairs with it, then turn on **Developer Mode**
(**Settings → Privacy & Security → Developer Mode**, the device restarts).
Set **Auto-Lock** to **Never** so the device stays reachable.

**b) Save the WebDriverAgent signing team.** WebDriverAgent (WDA) is the
XCTest app that Mercury installs on the device for iOS below 27 and for Appium.
List the teams of this Mac's signing certificates:

```bash
~/.mercury-farm/mercury wda-signing
```

Save one of the listed 10-character team IDs:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345
```

If that team already signed WDA under a bundle ID, pass it as well so the
existing provisioning profile is reused:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345 com.facebook.WebDriverAgentRunner
```

The setting is stored in `~/.mercury-farm/.ios-provider.env` and survives
every update. You do not need to set the team in the Xcode project.

**c) Install the iOS services:**

```bash
~/.mercury-farm/mercury ios-auto
```

`ios-auto` installs, in one step:

- the iOS provider as a LaunchAgent (starts again after a reboot),
- the RemoteXPC tunnel for the native iOS 27+ screen (runs as root, so
  **enter your macOS password when `sudo` asks**),
- the iOS 27+ touch input helper (`~/.mercury-farm/native/fastinput-helper`),
- the managed Appium server for the **Appium Inspector** tab and for Appium
  tests through Mercury (see [Using Appium](#using-appium)).

It prints a warning when no WDA signing team is saved. The first start of each
device builds WDA, which takes 1–3 minutes; the device shows **Preparing**
meanwhile. With a free Apple ID, trust the developer app on the device after the
first build (**Settings → General → VPN & Device Management**).

| Device | Screen and touch | Needs |
|---|---|---|
| iPhone/iPad with iOS 27+ | Native CoreDevice stream and Fast Input | RemoteXPC tunnel, touch input helper |
| iPhone/iPad below iOS 27 | WebDriverAgent | WDA signing team |
| Simulators | Meta idb | `IOS_ALLOW_SIMULATORS=1` (below) |

#### iOS simulators and the iPhone Duo (optional)

Set `IOS_ALLOW_SIMULATORS=1` in `~/.mercury-farm/config/variables.env` and run
`ios-auto` again to list booted simulators. The iPhone Duo simulator gets Fold
buttons; while it is open, Mercury shows and controls its inner screen with
[AXe](https://github.com/cameroncooke/AXe). AXe is GPL-3.0 licensed, so Mercury
does not ship it: **install it once on every Mac that runs an iPhone Duo
simulator**:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

Without AXe the open Duo shows a black screen; everything else works as
before. See [docs/ios-setup.md](docs/ios-setup.md) for details and which app
file to upload for devices and simulators.

### 5) Verify

```bash
~/.mercury-farm/mercury status
~/.mercury-farm/mercury ios-tunnel status     # iOS hosts
```

On an iOS host the end of `status` should read:

```text
iOS provider LaunchAgent: running
WDA signing team: ABCDE12345
iOS 27+ touch input helper: installed
Appium server: running (http://<MERCURY_DOMAIN>/appium)
```

`ios-tunnel status` should say `running` and list one tunnel per iOS 27+ device.
Anything else is covered in [Troubleshooting](#troubleshooting).

### 6) Open the UI and log in

Open the address that `mercury up` printed, `https://<MERCURY_DOMAIN>`
(example: `https://192.168.1.100`). The certificate is generated locally, so
the browser warns once. Log in with the [admin account](#admin-login-mock-auth).

### Browser sessions and caching

Reopening a tab starts with fresh in-memory device/API data. Runtime API responses
use `Cache-Control: no-store`; static JS/CSS assets and public API documentation
retain their existing caching behavior. If the browser restores a page from its
back/forward cache, Mercury discards inactive query data and refreshes active
queries, including device lists normally kept fresh through live updates. The
current view stays visible while fresh data loads, and in-flight changes are not
discarded.

The saved login token, cookies, language, theme, and other preferences are retained.
Authentication waits for the saved token to hydrate before deciding whether login
is needed, so a valid session can resume without another login. Expired or rejected
sessions still require authentication. Mercury does not clear the browser's global
cache or caches on the remote Android/iOS devices.

---

## Build From Source (Maintainers Only)

Building the image from source requires access to the private `mercury-ui`
submodule. Authorized maintainers:

```bash
git clone --recurse-submodules https://github.com/erdncyz/mercury-farm.git
cd mercury-farm
npm ci
npm --prefix ./ui ci          # UI deps (private submodule)
bash scripts/fetch-wda.sh     # WebDriverAgent Xcode project (iOS)
npm run stack:up:macos        # builds the image locally (compiles the UI)
./scripts/start-ios-provider.sh
```

Commit UI changes and bump the submodule pointer in one step:

```bash
npm run ui:commit -- "your message"
```

### WebDriverAgent

WebDriverAgent development moved from `appium/WebDriverAgent` to the
[`appium/appium-ios`](https://github.com/appium/appium-ios/tree/main/packages/webdriveragent)
monorepo. Mercury does not track it in git; `scripts/fetch-wda.sh` downloads
the Xcode project from the `appium-webdriveragent` npm package into
`WebDriverAgent/` (gitignored). The pinned version is `config.wdaVersion` in
`package.json` (currently **17.3.2**). Release bundles and
`scripts/deploy-ios-provider-runtime.sh` fetch it automatically; the
`WebDriverAgent Update` workflow opens a weekly PR when a newer version is
published.

After a `git pull` that changes the pinned version:

```bash
bash scripts/fetch-wda.sh
```

Manual bump to a specific WDA version:

```bash
npm pkg set config.wdaVersion=X.Y.Z
bash scripts/fetch-wda.sh
git commit -am "chore(deps): bump WebDriverAgent to X.Y.Z"
```

> **Signing survives upgrades only via `.ios-provider.env`.** Bumping
> WebDriverAgent replaces the Xcode project, so a `DEVELOPMENT_TEAM` set inside
> `WebDriverAgent.xcodeproj` is lost and every iOS worker then dies with
> `Signing for "WebDriverAgentRunner" requires a development team`. Save the
> team with `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]` (or
> `bash scripts/wda-signing.sh` in a checkout), which writes
> `.ios-provider.env` (gitignored, preserved across deploys):
>
> ```bash
> cat > ~/.mercury-farm/.ios-provider.env <<'EOF'
> IOS_WDA_DEVELOPMENT_TEAM=XXXXXXXXXX
> IOS_WDA_BUNDLE_ID=com.facebook.WebDriverAgentRunner
> EOF
> ```

### Publish a stable release

`package.json` is the release version source, but maintainers do not bump it
manually anymore. Push to `main` with Conventional Commit messages and Mercury
bumps the version automatically:

```bash
git push origin main
```

Version rules:

- `feat:` -> minor bump
- `type(scope)!:` or `BREAKING CHANGE` -> major bump
- all other commits -> patch bump

On push, the version workflow creates a `chore(release): vX.Y.Z` commit with
updated package files, then dispatches the release workflow for `main`. The
release workflow creates the Git tag, multi-architecture GHCR image, macOS
bundle, checksum, and GitHub Release together. Do not create release tags by hand.

---

## Admin Login (Mock Auth)

Use the following admin login:

- Name: `Mercury`
- Email: `mercury@test.com`

Notes:

- Mock form fields are empty by default; users fill their own values.
- In mock mode, first successful login is created as admin if no admin exists.

---

## Update and Roll Back

Update the host tools, Docker services, UI and iOS services together:

1. Open Terminal on the Mercury Mac (over SSH use `ssh -t` so `sudo` can ask
   for a password).
2. Run the update:

   ```bash
   ~/.mercury-farm/mercury update
   ```

3. If `sudo` asks for your macOS password, enter it. It is needed only when the
   release brings a newer RemoteXPC tunnel for the iOS 27+ screen.
4. Check the result:

   ```bash
   ~/.mercury-farm/mercury version
   ~/.mercury-farm/mercury status
   ```

5. Reload open Mercury browser tabs.

The update downloads the latest GitHub Release, verifies its checksum, pins the
digest of the matching `ghcr.io/erdncyz/mercury-farm:vX.Y.Z` image and
refreshes the stack. On iOS hosts it also redeploys the iOS provider, updates
the RemoteXPC tunnel, builds the iOS 27+ touch input helper if it is missing,
and installs or updates the managed Appium server. Configuration, the MongoDB
Docker volume and the WDA signing team in `~/.mercury-farm/.ios-provider.env`
are preserved, so iOS devices keep working without opening Xcode. If `status`
shows `WDA signing team: not set`, run step 4b of the
[Quick Start](#4-set-up-ios-skip-for-android-only-hosts).

If no password is entered (or there is no terminal), the update still completes
and prints a warning; iOS 27+ devices then show no screen until you run
`~/.mercury-farm/mercury ios-tunnel install`.

Mercury verifies every long-running service and the UI before completing an
update. If validation fails, it restores the previous host release, image
digest, Docker stack, and iOS provider. An interrupted update is recovered on
the next `mercury` command.

To install or roll back to an exact version:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --version v0.0.47
~/.mercury-farm/mercury up
~/.mercury-farm/mercury ios-auto  # when iOS support is enabled
```

For an Android-only install, add `--android-only` to the installer command and
omit `ios-auto`.

---

## Using Appium

Every Mercury Mac runs a managed Appium 4 server with the XCUITest and
UiAutomator2 drivers. It is reached through Mercury's own address, so users do
not install Appium or Appium Inspector. `ios-auto` and `update` install it on iOS
hosts; on Android-only hosts run `~/.mercury-farm/mercury appium` once (needs
Node.js and the Android SDK, see below).

Replace `<MERCURY_DOMAIN>` with the address of your Mercury, e.g. `192.168.1.100`:

| What | URL |
|---|---|
| Appium Inspector in the browser | `https://<MERCURY_DOMAIN>/inspector` |
| Appium server for tests and the desktop Inspector | `http://<MERCURY_DOMAIN>/appium` |
| Health check | `http://<MERCURY_DOMAIN>/appium/status` returns `"ready": true` |

The Appium server has no separate login: anyone who can reach Mercury can use
it, as with the device endpoints.

### Inspect a device in the browser

1. Open **Devices** and click **Use** on the device.
2. Open the **Appium Inspector** tab next to **Info** and click
   **Start Inspector**. Allow pop-ups for Mercury if the browser blocks them.
3. Appium Inspector opens in a new tab with the session already running. Tap
   and swipe there, select elements and copy their locators. On iOS, manual
   input on Mercury's screen pauses while Inspector runs.
4. Click **Stop Inspector** when you are done; leaving the device does the same.

While Inspector runs, the tab also shows the device endpoint and the
capabilities; **Copy capabilities** copies them for your own tests.

### Desktop Appium Inspector or your own tests

Point the client at Mercury's Appium server:

| Field | Value |
|---|---|
| Remote Host | `<MERCURY_DOMAIN>` |
| Remote Port | `80` |
| Remote Path | `/appium` |
| SSL | Off |

Full server URL: `http://<MERCURY_DOMAIN>/appium`, e.g. `http://192.168.1.100/appium`.

- **Do not use port `4723`.** Appium listens only on the Mercury Mac itself;
  other machines reach it through Mercury's `/appium` path on port 80.
- **Do not use `https://`.** Mercury's certificate is self-signed. Browsers let
  you accept it, but Appium clients (Python, Java, WebdriverIO, the desktop
  Inspector) reject it with `CERTIFICATE_VERIFY_FAILED` / `self signed
  certificate` before the request reaches Appium.

Get the device endpoint either way:

- **By hand:** **Use** the device, click **Start Inspector**, then **Copy
  capabilities**. Close the browser Inspector tab before starting your own
  session; a device runs one Appium session at a time.
- **From CI:** reserve the device and read `remoteConnectUrl` with the
  [Automation API](docs/appium-integration.md#1-get-token) (steps 1–3), and
  release the reservation when the tests end (step 5).

iOS capabilities (`appium:webDriverAgentUrl` is the iOS endpoint, e.g.
`http://192.168.1.100:28300`):

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:udid": "<device serial>",
  "appium:webDriverAgentUrl": "http://<MERCURY_DOMAIN>:<WDA port>",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Android capabilities (`appium:udid` is the Android endpoint, e.g.
`192.168.1.100:12010`):

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "<MERCURY_DOMAIN>:<ADB port>",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Add `appium:bundleId` (iOS) or `appium:appPackage` and `appium:appActivity`
(Android) to start an installed app.

Python:

```python
from appium import webdriver
from appium.options.common import AppiumOptions

options = AppiumOptions()
options.load_capabilities({...})  # the capabilities above
driver = webdriver.Remote("http://192.168.1.100/appium", options=options)
```

WebdriverIO (`wdio.conf.js`):

```js
export const config = {
  protocol: 'http',
  hostname: '192.168.1.100',
  port: 80,
  path: '/appium',
  capabilities: [{ /* the capabilities above */ }],
}
```

Java:

```java
IOSDriver driver = new IOSDriver(new URL("http://192.168.1.100/appium"), options);
```

Android sessions need the Android SDK on the Mercury Mac (Android Studio, or
`brew install --cask android-commandlinetools`). If you use ADB keys, add the
Mac's `~/.android/adbkey.pub` under **Settings → Keys**. More details:
[Appium integration](docs/appium-integration.md).

---

## Troubleshooting

Start with `~/.mercury-farm/mercury status`; it reports the iOS provider, the
WDA signing team, the touch input helper and Appium.

| Symptom | Fix |
|---|---|
| An iPhone is plugged in but not in the device list | Unlock it and tap **Trust**. `idevice_id -l` must list its serial. If `xcrun devicectl list devices` shows it as connected but `idevice_id -l` does not, usbmuxd is stuck: run `sudo kill $(pgrep -x usbmuxd)` (macOS restarts it, Mercury reconnects) or replug the cable. |
| An iOS device is listed but shows **Unable to start the device screen stream** | Below iOS 27: update Mercury to v0.20.1 or later and make sure a WDA signing team is saved. iOS 27+: run `~/.mercury-farm/mercury ios-tunnel status` and, if it is not `running`, `~/.mercury-farm/mercury ios-tunnel install`. |
| An iOS device keeps returning to **Preparing**; the log says `Signing for "WebDriverAgentRunner" requires a development team` | Save the team: `~/.mercury-farm/mercury wda-signing` (lists teams), then `~/.mercury-farm/mercury wda-signing TEAM_ID`. |
| An iOS 27+ screen shows but taps do nothing; the log says `fastinput-helper ENOENT` or `Physical input unavailable` | Run `~/.mercury-farm/mercury ios-auto`, or `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| The log says `iOS X.Y is not installed. Please download and install the platform` | Install that iOS platform in **Xcode → Settings → Components**. |
| The log says `Development services need to be enabled`, `Device is busy (Connecting to …)` or the device must be unlocked | Unlock the device, keep **Auto-Lock** at **Never**, check **Developer Mode**, and wait until Xcode finishes preparing the device (the first time after an iOS update). |
| A test fails with `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate` or `PKIX path building failed` | The client uses `https://`. Use `http://<MERCURY_DOMAIN>/appium` (port 80, SSL off). |
| A test cannot connect to `<MERCURY_DOMAIN>:4723` (timeout or connection refused) | Port 4723 is only open on the Mercury Mac. Use `http://<MERCURY_DOMAIN>/appium`. |
| **Could not start Appium Inspector**, or the Inspector tab opens without a session | Run `~/.mercury-farm/mercury appium`, then check `curl http://127.0.0.1:4723/appium/status` on the Mac and `~/.mercury-farm/appium/appium.log`. On iOS the WDA signing team must be saved. |
| `~/.mercury-farm/current/WebDriverAgent` is empty (releases v0.4.1–v0.4.2) | `bash ~/.mercury-farm/current/scripts/fetch-wda.sh --force`, then `~/.mercury-farm/mercury ios-auto`. |

Logs:

| Component | Where |
|---|---|
| iOS provider and devices | `~/.mercury-farm-runtime/ios-provider.launchd.out.log` and `.err.log` |
| Appium server | `~/.mercury-farm/appium/appium.log` |
| RemoteXPC tunnel | `/Library/Logs/mercury-ios-tunnel.log` |
| Docker services | `~/.mercury-farm/mercury logs`, or the **Logs** page in the UI (admins) |

Follow the iOS log while reproducing a problem:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
```

See also [docs/troubleshooting.md](docs/troubleshooting.md).

---

## Hardware Recommendations (Android & iOS Fleet)

Common questions from users planning a physical device farm with Android and/or iOS devices.

### Internet / Network

A **1 Gbps** wired connection at the device location is more than sufficient for up to 20 concurrent devices. Screen streaming + control traffic per device is well under 10 Mbps. The real bottleneck is almost never the uplink — it is the host CPU/RAM, USB hub quality, and device agent stability (ADB for Android, WebDriverAgent for iOS).

> Connect the host machine via **wired Ethernet** (not Wi-Fi). WebSocket screen streams are sensitive to packet jitter.

### Mac mini

| Model | Notes |
|---|---|
| **Mac mini M2 Pro / M4 Pro** ✓ | Recommended for 10–20 devices. Extra CPU cores and memory bandwidth handle concurrent device workers comfortably. |
| Mac mini M2 / M4 base | Adequate for up to ~10 devices. |

> iOS automation requires macOS + Xcode. Android-only setups can also run on Linux, but macOS is the primary supported platform.

### USB Hubs

Avoid generic or passive hubs — they are the #1 cause of device drops with large fleets, for both Android and iOS.

- Use **powered USB hubs** with per-port power switching (e.g. Anker PowerExpand, BYEASY industrial USB 3.0 hubs rated 20W+ per port).
- Connect **no more than 7–8 devices per hub**, even if the hub supports more ports. For 20 devices, spread them across **3 hubs**.
- Plug hubs directly into Mac mini USB-A or USB-C ports — **do not chain hubs**.
- Use **short cables (0.5 m)** — long cables increase connection noise.

### Android Devices

- Enable **Developer Options** and turn on **USB Debugging** on each device.
- Set **Stay awake while charging** to prevent the screen from sleeping during sessions.
- Keep devices on a consistent Android version per test requirement; ADB reconnects automatically on reboot.

### iOS Devices (iPhones / iPads)

- Keep all devices on the **same iOS version** if possible — simplifies WebDriverAgent builds and avoids per-device re-pairing.
- Enable **Developer Mode** on each device before provisioning (iOS 16+: Settings → Privacy & Security → Developer Mode).
- Trust the developer certificate on each device after WDA signing (Settings → General → VPN & Device Management).

### Screen Streaming Notes

| Platform | Technology | Notes |
|---|---|---|
| **Android** | Minicap / Scrcpy over WebSocket | Works out of the box, low latency |
| **iOS 27+** | Native CoreDevice screen stream (HEVC) over a RemoteXPC tunnel → `@appium/media-proxy` H.264 | Default; `mercury ios-auto` and `mercury update` install the tunnel (asks for the `sudo` password once), or run `mercury ios-tunnel install`. Full screen resolution at up to `IOS_SCREEN_MIRROR_FRAME_RATE` (30 fps by default); about three quarters of one CPU core per watched device while its screen moves. Without a running tunnel the screen does not start |
| **iOS below 27** | WebDriverAgent MJPEG → VideoToolbox H.264 | Used for physical devices below iOS 27, which have no native stream; limited to ~10-15 fps by XCTest screenshots. WDA starts with the device and also handles touch |
| **iOS below 27 (experimental)** | USB screen mirroring (CoreMediaIO/AVFoundation) → VideoToolbox H.264 | Opt-in for the whole provider with `IOS_SCREEN_CAPTURE_MODE=auto`; ~30 fps. **Experimental:** starting mirroring makes the device re-enumerate on USB, so its WDA tunnels drop for ~2 s and are reconnected; long sessions are not yet validated. Also requires **Camera** permission for the provider process |

**Bandwidth tuning** — defaults are optimized for ~1-2 Mbps per device (15 fps), matching commercial device farms. Streams automatically pause when the browser tab is hidden, and iOS frame resolution adapts to the viewer window size. Override via environment variables:

| Variable | Default | Effect |
|---|---|---|
| `SCREEN_FRAME_RATE` | `15` | Frames per second (Android and iOS MJPEG fallback). Raise to 24-30 for smoother motion at 2-4x bandwidth |
| `SCREEN_JPEG_QUALITY` | `25` (Android) / `15` (iOS) | JPEG compression quality (1-100) |
| `IOS_SCREEN_CAPTURE_MODE` | `native` | Screen source for physical devices below iOS 27: `native` (WDA MJPEG, since these devices have no native stream), `mjpeg` (WDA screenshots), experimental `auto` (USB mirroring, then MJPEG) or `avcapture` (mirroring only, fail loudly). iOS 27+ devices always use the native stream and simulators Meta idb |
| `IOS_SCREEN_MIRROR_FRAME_RATE` | `30` | Frame rate for the native stream and the USB mirroring path (1-60) |
| `IOS_SCREEN_NATIVE_BITRATE` | `4000000` | H.264 bitrate in bits/s for the iOS 27+ native stream |
| `SCREEN_WEBRTC_BITRATE` | `1500000` | iOS H.264 bitrate in bits/s; raise to 3-4 Mbps for crisper text at 30 fps |
| `IOS_WDA_MJPEG_QUALITY` | `10` | WDA-side JPEG quality for the iOS MJPEG fallback |
| `IOS_WDA_MJPEG_SCALING` | `50` | iOS MJPEG fallback resolution scaling cap (percent); actual scaling adapts to viewer window |
| `IOS_WDA_WAIT_FOR_IDLE_TIMEOUT` | `0` | Seconds WDA waits for UI idle before taps; `0` gives snappiest touch response |

Example — higher quality on a fast LAN:

```bash
SCREEN_FRAME_RATE=30 SCREEN_JPEG_QUALITY=40 ./scripts/install.sh
```

---

## Support

- In-app `Contact Support` points to: [GitHub Issues](https://github.com/erdncyz/mercury-farm/issues)

---

## Releases, Tags, and Packages

Each stable version has three matching parts:

- **GitHub Release**: the user-facing download with `install.sh`, the macOS host
    bundle, checksum, and release notes.
- **Git tag**: the immutable source marker for maintainers. Users do not need to
    clone or download a tag.
- **GHCR package**: `ghcr.io/erdncyz/mercury-farm:vX.Y.Z`, containing the backend
    and compiled UI. The installer pulls it automatically.

The release, tag, and package always use the same `vX.Y.Z`. `stable` and `latest`
point to the newest stable image, while normal installations pin the immutable
image digest to prevent host/UI version drift or tag mutation.

Manual image pull, normally not needed:

```bash
docker pull ghcr.io/erdncyz/mercury-farm:stable
```

---

## Documentation

**Start here:** [Documentation Index](docs/index.md) — organized by topic, available in English and Turkish.

Key documents:

- [Getting Started (EN + TR)](docs/getting-started.md)
- [Hardware Recommendations](#hardware-recommendations-android--ios-fleet) — Mac mini specs, USB hubs, network setup
- [H.264/WebRTC Feature Plan (EN + TR)](docs/h264-webrtc-feature-plan.md) — streaming upgrade roadmap with test-driven gates
- [iOS Setup (EN + TR)](docs/ios-setup.md)
- [Parallel Execution (EN + TR)](docs/parallel-execution.md)
- [Appium Setup (EN + TR)](docs/appium-setup.md)
- [Appium Integration (EN + TR)](docs/appium-integration.md)
- [Automation API (EN + TR)](docs/automation-api.md)
- [AI Assistants / MCP (EN + TR)](docs/mcp.md)
- [Architecture (EN)](docs/architecture.md) / [Mimari (TR)](docs/mimari.md)
- [Troubleshooting (EN + TR)](docs/troubleshooting.md)
- [Smart TV (Tizen) Guide (EN + TR)](docs/smart-tv-tizen.md)
- [ESP32 Notes (EN + TR)](docs/esp32.md)
- [Docker Services & Logs (EN + TR)](docs/docker-logs.md)
- [API Reference (EN + TR)](docs/API.md)

---

## Turkce Kurulum (Adim Adim)

Public kullanıcı repoyu clone etmez. GitHub Release, macOS host dosyalarını;
aynı sürümdeki GHCR Package ise backend ile derlenmiş UI'yi getirir.

Aşağıdaki tüm komutları **cihazların takılı olduğu Mac'te, Terminal'de**,
oturum açmış kullanıcıyla çalıştırın (`sudo` ile değil). Yönetici yetkisi
gereken komutlar macOS şifrenizi kendileri sorar.

### 1) Gereksinimleri kur

`brew --version` hata verirse önce [Homebrew](https://brew.sh/)'u kurun, sonra:

```bash
brew install --cask docker
brew install --cask android-platform-tools
open -a Docker        # Docker Desktop çalışıyor diyene kadar bekleyin
```

**iOS için (yalnızca Android kullanacaksanız atlayın):**

1. App Store'dan tam **Xcode**'u kurun (Command Line Tools tek başına
   WebDriverAgent'ı derleyemez), bir kez açın ve bileşenlerini kurmasına izin verin.
2. Xcode'u seçin ve lisansını kabul edin:

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   xcodebuild -runFirstLaunch
   ```

3. **Xcode → Settings → Accounts** bölümüne WebDriverAgent'ı imzalayacak
   ekibin Apple ID'sini ekleyin (birkaç cihaz için ücretsiz Apple ID yeterlidir).
4. Bir cihazda Xcode'un henüz bilmediği bir iOS sürümü varsa onu
   **Xcode → Settings → Components** bölümünden kurun.
5. Host araçlarını kurun:

   ```bash
   brew install node libimobiledevice usbmuxd
   ```

### 2) Mercury'yi kur

Android ve iOS destekli tam kurulum:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
```

Yalnızca Android kullanacaksanız Node ve Xcode gerekmez:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --android-only
```

Kurucu arşivin checksum değerini doğrular, Mercury'yi `~/.mercury-farm`
dizinine kurar ve Docker image'ını değişmez digest'iyle sabitler. npm
deprecation uyarıları beklenen ve zararsız uyarılardır.

### 3) Mercury servislerini başlat

```bash
~/.mercury-farm/mercury up
```

İlk çalıştırma Docker image'ını indirdiği için birkaç dakika sürebilir;
`[+] pull x/y` satırları normaldir. Komut `Mercury is running at
https://<adres>` satırıyla biter.

### 4) iOS'u kur (yalnızca Android kullanacaksanız atlayın)

**a) Her iPhone/iPad'i bir kez hazırlayın.** Cihazı veri kablosuyla bağlayın,
kilidini açın ve *Bu Bilgisayara Güvenilsin mi?* sorusunda **Güven**'e dokunun.
Xcode'un cihazla eşleşmesi için **Xcode → Window → Devices and Simulators**
penceresini bir kez açın, sonra **Geliştirici Modu**'nu açın (**Ayarlar →
Gizlilik ve Güvenlik → Geliştirici Modu**, cihaz yeniden başlar).
Cihaza her zaman erişilebilmesi için **Otomatik Kilit**'i **Asla** yapın.

**b) WebDriverAgent imzalama ekibini kaydedin.** WebDriverAgent (WDA),
Mercury'nin iOS 27 altındaki cihazlar ve Appium için cihaza kurduğu XCTest
uygulamasıdır. Bu Mac'teki imza sertifikalarının ekiplerini listeleyin:

```bash
~/.mercury-farm/mercury wda-signing
```

Listelenen 10 karakterlik Team ID'lerden birini kaydedin:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345
```

Bu ekip WDA'yı daha önce belirli bir bundle ID ile imzaladıysa, mevcut
provisioning profile'ın kullanılması için onu da verin:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345 com.facebook.WebDriverAgentRunner
```

Ayar `~/.mercury-farm/.ios-provider.env` dosyasına yazılır ve her
güncellemede korunur. Team'i Xcode projesinde ayarlamanız gerekmez.

**c) iOS servislerini kurun:**

```bash
~/.mercury-farm/mercury ios-auto
```

`ios-auto` tek adımda şunları kurar:

- iOS provider'ı LaunchAgent olarak (Mac yeniden başlayınca kendisi açılır),
- iOS 27+ yerel ekran akışı için RemoteXPC tünelini (root olarak çalışır,
  **`sudo` sorduğunda macOS şifrenizi girin**),
- iOS 27+ dokunma yardımcısını (`~/.mercury-farm/native/fastinput-helper`),
- **Appium Inspector** sekmesi ve Mercury üzerinden Appium testleri için
  yönetilen Appium sunucusunu (bkz. [Appium kullanımı](#appium-kullanımı)).

WDA imzalama ekibi kaydedilmemişse uyarı yazar. Her cihazın ilk açılışında WDA
derlenir; bu 1–3 dakika sürer ve cihaz bu sırada **Preparing** görünür.
Ücretsiz Apple ID kullanıyorsanız ilk derlemeden sonra cihazda geliştirici
uygulamasına güvenin (**Ayarlar → Genel → VPN ve Aygıt Yönetimi**).

| Cihaz | Görüntü ve dokunma | Gerekenler |
|---|---|---|
| iOS 27+ iPhone/iPad | Yerel CoreDevice akışı ve Fast Input | RemoteXPC tüneli, dokunma yardımcısı |
| iOS 27 altı iPhone/iPad | WebDriverAgent | WDA imzalama ekibi |
| Simülatörler | Meta idb | `IOS_ALLOW_SIMULATORS=1` (aşağıda) |

#### iOS simülatörleri ve iPhone Duo (isteğe bağlı)

Açık simülatörleri listelemek için `~/.mercury-farm/config/variables.env`
dosyasına `IOS_ALLOW_SIMULATORS=1` ekleyip `ios-auto`'yu yeniden çalıştırın.
iPhone Duo simülatörüne Katlama butonları gelir; Duo açıkken Mercury iç ekranı
[AXe](https://github.com/cameroncooke/AXe) ile gösterir ve kontrol eder. AXe
GPL-3.0 lisanslı olduğu için Mercury ile birlikte dağıtılmaz: **iPhone Duo
simülatörü çalıştıran her Mac'e bir kez kurun**:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

AXe yoksa açık Duo'da ekran siyah görünür; geri kalan her şey eskisi gibi
çalışır. Ayrıntılar ve cihaz/simülatör için hangi uygulama dosyasının
yükleneceği [docs/ios-setup.md](docs/ios-setup.md) içinde.

### 5) Kurulumu doğrula

```bash
~/.mercury-farm/mercury status
~/.mercury-farm/mercury ios-tunnel status     # iOS host'ları
```

iOS host'unda `status` çıktısının sonu şöyle olmalıdır:

```text
iOS provider LaunchAgent: running
WDA signing team: ABCDE12345
iOS 27+ touch input helper: installed
Appium server: running (http://<MERCURY_DOMAIN>/appium)
```

`ios-tunnel status` `running` demeli ve her iOS 27+ cihaz için bir tünel
listelemelidir. Farklı bir sonuç için [Sorun giderme](#sorun-giderme)'ye bakın.

### 6) Arayüzü aç ve giriş yap

`mercury up`'ın yazdığı adresi açın: `https://<MERCURY_DOMAIN>`
(örnek: `https://192.168.1.100`). Sertifika yerel olarak üretildiği için
tarayıcı ilk açılışta bir kez uyarır. Admin girişi:

- Name: `Mercury`
- Email: `mercury@test.com`

Mock auth modunda ilk başarılı giriş yapan kullanıcı admin olarak oluşturulur.

### 7) Yeni sürüme güncelle

1. Mercury Mac'inde Terminal'i açın (SSH ile bağlanıyorsanız `sudo`'nun şifre
   sorabilmesi için `ssh -t` kullanın).
2. Güncellemeyi çalıştırın:

   ```bash
   ~/.mercury-farm/mercury update
   ```

3. `sudo` macOS şifrenizi sorarsa girin. Bu yalnızca sürüm iOS 27+ ekranı için
   daha yeni bir RemoteXPC tüneli getirdiğinde gerekir.
4. Sonucu kontrol edin:

   ```bash
   ~/.mercury-farm/mercury version
   ~/.mercury-farm/mercury status
   ```

5. Açık Mercury sekmelerini yenileyin.

Güncelleme host dosyalarını, backend'i ve UI'yi birlikte yeniler. iOS
host'larında iOS provider'ı yeniden kurar, RemoteXPC tünelini günceller,
eksikse iOS 27+ dokunma yardımcısını derler ve yönetilen Appium sunucusunu
kurar ya da günceller. Ayarlar, MongoDB verileri ve
`~/.mercury-farm/.ios-provider.env` içindeki WDA imzalama ekibi korunur; iOS
cihazlar Xcode açmadan çalışmaya devam eder. `status` `WDA signing team: not
set` gösterirse 4b adımını uygulayın. Sağlık kontrolü başarısız olursa önceki
sürüm otomatik geri yüklenir.

Şifre girilmezse (ya da terminal yoksa) güncelleme yine tamamlanır ve bir uyarı
yazar; iOS 27+ cihazlar `~/.mercury-farm/mercury ios-tunnel install`
çalıştırılana kadar ekran göstermez.

### 8) Belirli bir sürüme geri dön

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --version v0.0.47
~/.mercury-farm/mercury up
~/.mercury-farm/mercury ios-auto  # iOS kullanıyorsanız
```

### 9) Logları görüntüle

```bash
~/.mercury-farm/mercury logs
```

### Appium kullanımı

Her Mercury Mac'i XCUITest ve UiAutomator2 sürücüleriyle yönetilen bir Appium 4
sunucusu çalıştırır. Sunucuya Mercury'nin kendi adresinden ulaşılır;
kullanıcıların Appium veya Appium Inspector kurması gerekmez. iOS host'larında
`ios-auto` ve `update` onu kurar; yalnızca Android kullanan host'larda bir kez
`~/.mercury-farm/mercury appium` çalıştırın (Node.js ve Android SDK gerekir,
aşağıya bakın).

`<MERCURY_DOMAIN>` yerine Mercury adresinizi yazın, örn. `192.168.1.100`:

| Ne | URL |
|---|---|
| Tarayıcıda Appium Inspector | `https://<MERCURY_DOMAIN>/inspector` |
| Testler ve masaüstü Inspector için Appium sunucusu | `http://<MERCURY_DOMAIN>/appium` |
| Sağlık kontrolü | `http://<MERCURY_DOMAIN>/appium/status` `"ready": true` döner |

Appium sunucusunun ayrı bir girişi yoktur: cihaz endpoint'lerinde olduğu gibi
Mercury'ye erişebilen herkes kullanabilir.

**Tarayıcıda cihaz incelemek:**

1. **Devices** sayfasında cihazda **Use**'a tıklayın.
2. **Info**'nun yanındaki **Appium Inspector** sekmesini açıp **Start
   Inspector**'a tıklayın. Tarayıcı açılır pencereyi engellerse Mercury'ye izin
   verin.
3. Appium Inspector yeni sekmede, oturum açılmış olarak gelir. Orada dokunup
   kaydırın, element seçin ve locator kopyalayın. iOS'ta Inspector çalışırken
   Mercury ekranındaki manuel giriş durur.
4. İşiniz bitince **Stop Inspector**'a tıklayın; cihazı bırakmak da aynısını yapar.

Inspector çalışırken sekme cihaz endpoint'ini ve capability'leri de gösterir;
**Copy capabilities** bunları kendi testleriniz için kopyalar.

**Masaüstü Appium Inspector veya kendi testleriniz:**

İstemciyi Mercury'nin Appium sunucusuna yönlendirin:

| Alan | Değer |
|---|---|
| Remote Host | `<MERCURY_DOMAIN>` |
| Remote Port | `80` |
| Remote Path | `/appium` |
| SSL | Kapalı |

Tam sunucu adresi: `http://<MERCURY_DOMAIN>/appium`, örn. `http://192.168.1.100/appium`.

- **`4723` portunu kullanmayın.** Appium yalnızca Mercury Mac'inin kendisinde
  dinler; diğer makineler ona 80 portundaki `/appium` yolundan ulaşır.
- **`https://` kullanmayın.** Mercury'nin sertifikası self-signed'dır. Tarayıcı
  kabul etmenize izin verir ama Appium istemcileri (Python, Java, WebdriverIO,
  masaüstü Inspector) istek Appium'a ulaşmadan `CERTIFICATE_VERIFY_FAILED` /
  `self signed certificate` hatasıyla reddeder.

Cihaz endpoint'ini iki yoldan alabilirsiniz:

- **Elle:** cihazı **Use** edin, **Start Inspector**'a, sonra **Copy
  capabilities**'e tıklayın. Kendi oturumunuzu başlatmadan önce tarayıcıdaki
  Inspector sekmesini kapatın; bir cihazda aynı anda tek Appium oturumu çalışır.
- **CI'dan:** [Automation API](docs/appium-integration.md#1-token-al) ile cihazı
  ayırın ve `remoteConnectUrl`'i okuyun (1–3. adımlar); testler bitince
  rezervasyonu bırakın (5. adım).

iOS capability'leri (`appium:webDriverAgentUrl` iOS endpoint'idir, örn.
`http://192.168.1.100:28300`):

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:udid": "<cihaz seri numarası>",
  "appium:webDriverAgentUrl": "http://<MERCURY_DOMAIN>:<WDA portu>",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Android capability'leri (`appium:udid` Android endpoint'idir, örn.
`192.168.1.100:12010`):

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "<MERCURY_DOMAIN>:<ADB portu>",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Kurulu bir uygulamayı açmak için `appium:bundleId` (iOS) ya da
`appium:appPackage` ve `appium:appActivity` (Android) ekleyin. Sunucu adresi
her istemcide aynıdır:

```python
driver = webdriver.Remote("http://192.168.1.100/appium", options=options)  # Python
```

```js
// WebdriverIO: wdio.conf.js
export const config = { protocol: 'http', hostname: '192.168.1.100', port: 80, path: '/appium', capabilities: [{ /* ... */ }] }
```

```java
IOSDriver driver = new IOSDriver(new URL("http://192.168.1.100/appium"), options); // Java
```

Android oturumları için Mercury Mac'inde Android SDK gerekir (Android Studio veya
`brew install --cask android-commandlinetools`). ADB anahtarı kullanıyorsanız
Mac'in `~/.android/adbkey.pub` dosyasını **Settings → Keys**'e ekleyin.
Ayrıntılar: [Appium entegrasyonu](docs/appium-integration.md).

### Sorun giderme

İlk olarak `~/.mercury-farm/mercury status` çalıştırın; iOS provider, WDA
imzalama ekibi, dokunma yardımcısı ve Appium durumunu gösterir.

| Belirti | Çözüm |
|---|---|
| iPhone takılı ama cihaz listesinde yok | Kilidini açıp **Güven**'e dokunun. `idevice_id -l` seri numarasını listelemelidir. `xcrun devicectl list devices` cihazı bağlı gösterip `idevice_id -l` göstermiyorsa usbmuxd takılmıştır: `sudo kill $(pgrep -x usbmuxd)` çalıştırın (macOS yeniden başlatır, Mercury yeniden bağlanır) veya kabloyu çıkarıp takın. |
| iOS cihaz listede ama açınca **Unable to start the device screen stream** | iOS 27 altı: Mercury'yi v0.20.1 veya sonrasına güncelleyin ve WDA imzalama ekibinin kayıtlı olduğundan emin olun. iOS 27+: `~/.mercury-farm/mercury ios-tunnel status` çalıştırın; `running` değilse `~/.mercury-farm/mercury ios-tunnel install`. |
| iOS cihaz sürekli **Preparing**'e dönüyor; logda `Signing for "WebDriverAgentRunner" requires a development team` | Ekibi kaydedin: `~/.mercury-farm/mercury wda-signing` (ekipleri listeler), sonra `~/.mercury-farm/mercury wda-signing TEAM_ID`. |
| iOS 27+ ekran görünüyor ama dokunma çalışmıyor; logda `fastinput-helper ENOENT` veya `Physical input unavailable` | `~/.mercury-farm/mercury ios-auto` ya da `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput` çalıştırın. |
| Logda `iOS X.Y is not installed. Please download and install the platform` | O iOS platformunu **Xcode → Settings → Components**'tan kurun. |
| Logda `Development services need to be enabled`, `Device is busy (Connecting to …)` veya cihazın kilidinin açılması gerektiği yazıyor | Cihazın kilidini açın, **Otomatik Kilit**'i **Asla** yapın, **Geliştirici Modu**'nu kontrol edin ve Xcode'un cihazı hazırlamasını bekleyin (iOS güncellemesinden sonraki ilk bağlantıda). |
| Test `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate` veya `PKIX path building failed` hatası veriyor | İstemci `https://` kullanıyor. `http://<MERCURY_DOMAIN>/appium` kullanın (port 80, SSL kapalı). |
| Test `<MERCURY_DOMAIN>:4723` adresine bağlanamıyor (zaman aşımı veya connection refused) | 4723 portu yalnızca Mercury Mac'inde açıktır. `http://<MERCURY_DOMAIN>/appium` kullanın. |
| **Could not start Appium Inspector** ya da Inspector sekmesi oturumsuz açılıyor | `~/.mercury-farm/mercury appium` çalıştırın; Mac'te `curl http://127.0.0.1:4723/appium/status` ve `~/.mercury-farm/appium/appium.log`'u kontrol edin. iOS'ta WDA imzalama ekibi kayıtlı olmalıdır. |
| `~/.mercury-farm/current/WebDriverAgent` boş (v0.4.1–v0.4.2 sürümleri) | `bash ~/.mercury-farm/current/scripts/fetch-wda.sh --force`, ardından `~/.mercury-farm/mercury ios-auto`. |

Loglar:

| Bileşen | Yer |
|---|---|
| iOS provider ve cihazlar | `~/.mercury-farm-runtime/ios-provider.launchd.out.log` ve `.err.log` |
| Appium sunucusu | `~/.mercury-farm/appium/appium.log` |
| RemoteXPC tüneli | `/Library/Logs/mercury-ios-tunnel.log` |
| Docker servisleri | `~/.mercury-farm/mercury logs` veya arayüzdeki **Logs** sayfası (admin) |

Sorunu tekrar üretirken iOS logunu izleyin:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
```

Ayrıca bkz. [docs/troubleshooting.md](docs/troubleshooting.md).

### Donanim Onerileri (Android ve iOS Filo)

Android ve/veya iOS cihaz filosu kurmayı planlayan kullanıcıların sıkça sorduğu sorular.

**İnternet / Ağ**

Cihazların bulunduğu konumda **1 Gbps** kablolu bağlantı, 20 eş zamanlı cihaz için fazlasıyla yeterlidir. Cihaz başına ekran akışı + kontrol trafiği 10 Mbps'nin çok altındadır. Gerçek darboğaz neredeyse hiçbir zaman internet hattı değil; host CPU/RAM, USB hub kalitesi ve cihaz agent stabilitesidir (Android için ADB, iOS için WebDriverAgent).

> Host makineyi **kablolu Ethernet** ile bağlayın (Wi-Fi değil). WebSocket ekran akışları paket gecikmesine duyarlıdır.

**Mac mini**

| Model | Notlar |
|---|---|
| **Mac mini M2 Pro / M4 Pro** ✓ | 10–20 cihaz için önerilir. Fazladan CPU çekirdeği ve bellek bant genişliği, eş zamanlı cihaz worker'larını rahatça kaldırır. |
| Mac mini M2 / M4 base | ~10 cihaza kadar yeterlidir. |

> iOS otomasyonu macOS + Xcode gerektirir. Yalnızca Android kullanıyorsanız Linux'ta da çalışır; ancak birincil desteklenen platform macOS'tur.

**USB Hub**

Ucuz veya pasif hub kullanmayın — büyük filolarda hem Android hem iOS cihaz düşmelerinin 1 numaralı nedeni budur.

- Port başına 20W+ güç sağlayan **harici güçlü (powered) USB hub** kullanın (örn. Anker PowerExpand, BYEASY endüstriyel USB 3.0 hub).
- Hub başına **en fazla 7–8 cihaz** bağlayın, hub'ın daha fazla portu olsa bile. 20 cihaz için **3 hub**'a dağıtın.
- Hub'ları Mac mini USB-A veya USB-C portlarına doğrudan takın — **hub'ları birbirine zincirlemeyin**.
- **Kısa kablo (0,5 m)** kullanın — uzun kablolar bağlantı gürültüsünü artırır.

**Android Cihaz Hazırlığı**

- Her cihazda **Geliştirici Seçenekleri**'ni açın ve **USB Hata Ayıklama**'yı etkinleştirin.
- Oturum sırasında ekranın kararmaması için **Şarj olurken açık kal** seçeneğini aktif edin.
- ADB yeniden başlatma sonrasında otomatik bağlanır; cihazları test gereksinimine göre tutarlı Android sürümünde tutun.

**iOS Cihaz Hazırlığı (iPhone / iPad)**

- Mümkünse tüm cihazları **aynı iOS sürümünde** tutun — WebDriverAgent derlemeyi kolaylaştırır ve yeniden eşleştirme sorunlarını önler.
- Her cihazda **Geliştirici Modu**'nu etkinleştirin (iOS 16+: Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu).
- WDA imzalandıktan sonra her cihazda geliştirici sertifikasına güven verin (Ayarlar → Genel → VPN ve Aygıt Yönetimi).

**Ekran Akışı Notları**

| Platform | Teknoloji | Notlar |
|---|---|---|
| **Android** | Minicap / Scrcpy over WebSocket | Kutudan çıkar, düşük gecikme |
| **iOS 27+** | RemoteXPC tüneli üzerinden yerel CoreDevice ekran akışı (HEVC) → `@appium/media-proxy` H.264 | Varsayılan; tüneli `mercury ios-auto` ve `mercury update` kurar (bir kez `sudo` şifresini sorar) ya da `mercury ios-tunnel install` çalıştırılır. Tam ekran çözünürlüğü, en fazla `IOS_SCREEN_MIRROR_FRAME_RATE` (varsayılan 30 fps); izlenen cihaz başına, ekranı hareket ederken bir CPU çekirdeğinin yaklaşık dörtte üçü. Tünel çalışmıyorsa ekran açılmaz |
| **iOS 27 altı** | WebDriverAgent MJPEG → VideoToolbox H.264 | Yerel akışı olmayan iOS 27 altı fiziksel cihazlarda kullanılır; XCTest ekran görüntüleri nedeniyle ~10-15 fps ile sınırlıdır. WDA cihazla birlikte başlar ve dokunmayı da yönetir |
| **iOS 27 altı (deneysel)** | USB ekran yansıtma (CoreMediaIO/AVFoundation) → VideoToolbox H.264 | Tüm provider için `IOS_SCREEN_CAPTURE_MODE=auto` ile açılır; ~30 fps. **Deneysel:** yansıtma başlayınca cihaz USB'de yeniden tanıtılır, WDA tünelleri ~2 sn kopar ve yeniden bağlanır; uzun oturumlar henüz doğrulanmadı. Ayrıca provider sürecine **Kamera** izni gerekir |

**Bant genişliği ayarı** — varsayılanlar cihaz başına ~1-2 Mbps (15 fps) için optimize edilmiştir; ticari cihaz çiftlikleriyle aynı seviyededir. Tarayıcı sekmesi gizlendiğinde akış otomatik duraklar, iOS kare çözünürlüğü izleyici pencere boyutuna uyum sağlar. Ortam değişkenleriyle değiştirilebilir:

| Değişken | Varsayılan | Etkisi |
|---|---|---|
| `SCREEN_FRAME_RATE` | `15` | Saniyedeki kare sayısı (Android ve iOS MJPEG yedeği). Daha akıcı görüntü için 24-30 yapın (2-4 kat bant genişliği) |
| `SCREEN_JPEG_QUALITY` | `25` (Android) / `15` (iOS) | JPEG sıkıştırma kalitesi (1-100) |
| `IOS_SCREEN_CAPTURE_MODE` | `native` | iOS 27 altındaki fiziksel cihazların ekran kaynağı: `native` (bu cihazlarda yerel akış olmadığı için WDA MJPEG), `mjpeg` (WDA ekran görüntüsü), deneysel `auto` (önce USB yansıtma, sonra MJPEG) veya `avcapture` (yalnızca yansıtma, hata verir). iOS 27+ cihazlar her zaman yerel akışı, simülatörler Meta idb'yi kullanır |
| `IOS_SCREEN_MIRROR_FRAME_RATE` | `30` | Yerel akışın ve USB yansıtma yolunun kare hızı (1-60) |
| `IOS_SCREEN_NATIVE_BITRATE` | `4000000` | iOS 27+ yerel akışının H.264 bit hızı (bit/s) |
| `SCREEN_WEBRTC_BITRATE` | `1500000` | iOS H.264 bit hızı (bit/s); 30 fps'de daha net metin için 3-4 Mbps yapın |
| `IOS_WDA_MJPEG_QUALITY` | `10` | iOS MJPEG yedeğinde WDA JPEG kalitesi |
| `IOS_WDA_MJPEG_SCALING` | `50` | iOS MJPEG yedeği çözünürlük ölçekleme tavanı (yüzde); gerçek ölçek izleyici pencereye uyum sağlar |
| `IOS_WDA_WAIT_FOR_IDLE_TIMEOUT` | `0` | WDA'nın tap öncesi UI idle bekleme süresi (saniye); `0` en hızlı dokunma tepkisi |

---

### Sorun/Yardim

- [Issue ac](https://github.com/erdncyz/mercury-farm/issues)
- [Troubleshooting](docs/troubleshooting.md)

---

## License

Copyright 2026 Erdinc Yilmaz

The backend and CLI in this repository are licensed under the Apache License,
Version 2.0 (below). The web UI (`ui/`) is **proprietary** and is maintained in
a separate **private** repository, referenced here as a git submodule. Its
source is **not** publicly available and access requires authorization. Public
users should run Mercury via the prebuilt Docker image. All rights to the UI are
reserved.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

BSD 3-Clause: https://opensource.org/license/bsd-3-clause
