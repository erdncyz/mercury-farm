# Automation API (EN + TR)

This document explains how to reserve/release devices for automated test runs,
where Appium fits in, and how runs show up on the **Builds** page.

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

Related guides:

- [Appium and Appium Inspector](./appium-integration.md) — Mercury's Appium server, Inspector, capabilities
- [Parallel runs](./parallel-execution.md) — multiple devices and CI workers

---

## English

### The big picture

Mercury is the **device broker**. Appium is the WebDriver server: use
**Mercury's Appium** at `http://YOUR_DOMAIN/appium` (Topology A) or run your own
on the **test runner** (Topology B). The test client may run on a different
machine from Appium.

```text
┌──────────────────┐   1. reserve / 4. release   ┌─────────────┐
│ CI runner/laptop │ ──────────────────────────▶ │   Mercury   │
│ test client      │ ◀── 2. remoteConnectUrl ─── │  + Builds   │
└────────┬─────────┘                              └─────────────┘
         │ 3. WebDriver session
         ▼
┌──────────────────┐   Android: adb connect on this host
│ Appium server    │   iOS: normalized WDA URL
│ Mercury or local │ ──────────────────────────▶ real devices
└──────────────────┘
```

A full run always follows the same order:

1. **Reserve** devices: `GET /api/v1/autotests?run=NAME&...` — the `run` name is what appears on the **Builds** page.
2. **Connect**: `POST /api/v1/autotests/useDevice` per device → `remoteConnectUrl` (`adb connect` on Android, `appium:webDriverAgentUrl` on iOS).
3. **Execute the tests through Appium** at `APPIUM_URL`: Mercury's Appium
   (`http://YOUR_DOMAIN/appium`) or a server you start on the runner
   (`appium --address 127.0.0.1 --port 4723`).

4. **Release** the group in the `finally`/cleanup step: `DELETE /api/v1/autotests?group=GROUP_ID`.

While step 3 is running, the run is visible as `Running` on the Builds page and
the device screens can be watched live.

### Where to run Appium (two topologies)

If your farm UI is at `https://YOUR_DOMAIN/#/`:

| Purpose | Address |
| --- | --- |
| Mercury UI (browser) | `https://YOUR_DOMAIN/#/` |
| Mercury REST API (reserve/release) | `https://YOUR_DOMAIN/api/v1/...` |
| Mercury's Appium server (WebDriver) | `http://YOUR_DOMAIN/appium` — plain HTTP on port 80 |

**Topology A — Mercury's Appium (recommended)**

Every Mercury Mac runs a managed Appium server with the XCUITest and
UiAutomator2 drivers ([Appium](./appium-integration.md)). Test code on any
machine uses `APPIUM_URL=http://YOUR_DOMAIN/appium`; nothing else is installed
on the runner.

- **Android:** pass `remoteConnectUrl` as `appium:udid`. Mercury's Appium runs
  `adb connect` itself and disconnects when the session ends. Mercury trusts
  its own Mac's ADB key, so no key has to be added to the reserving account.
- **iOS:** pass the WDA endpoint as `appium:webDriverAgentUrl`. Mercury may
  return bare `HOST:PORT`; normalize it to `http://HOST:PORT` only when no
  scheme is present. The Ruby helper does this automatically.
- Do not use `https://` (clients reject the self-signed certificate) or port
  `4723` (only open on the Mercury Mac).

**Topology B — Appium on the test runner**

Install Appium and its driver on your laptop or CI agent and use
`APPIUM_URL=http://127.0.0.1:4723`. On Android, `adb connect $REMOTE_CONNECT_URL`
must then run on that runner, and its `~/.android/adbkey.pub` must be registered
under **Settings → Keys → ADB Keys**. Start the session once
`adb -s $REMOTE_CONNECT_URL get-state` says `device`; the examples below wait for it.

Reservation (`run`, `runUrl`) and release calls work the same in both
topologies, and runs appear on the **Builds** page either way.

### Base URL and Auth

> **Self-signed certificate:** Mercury generates its own HTTPS certificate, which scripts and test clients reject (`CERTIFICATE_VERIFY_FAILED`). Call the same API over `http://YOUR_DOMAIN` from scripts, or trust the certificate on the client.

All requests use bearer token auth:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" https://YOUR_DOMAIN/api/v1/user
```

### Core automation endpoints

- `GET /api/v1/autotests` → capture devices for a run
- `DELETE /api/v1/autotests?group=<groupId>` → release captured devices; several ids separated by commas release several runs at once (`404` only if all of them are over)
- `GET /api/v1/autotests/{id}/addDevices` → add devices to a run that is going on; takes `amount` with the filters below, or `serials`
- `POST /api/v1/autotests/useDevice` → mark one device as automation and get `remoteConnectUrl`
- `POST /api/v1/autotests/install/{serial}` → install an app on a device you use or have reserved ([below](#install-an-app))
- `GET /api/v1/builds` → list your automation runs (run history shown on the **Builds** page)
- `DELETE /api/v1/builds/{id}` → delete one finished run (owner or admin)
- `DELETE /api/v1/builds` → delete all finished runs (admins delete everything, users delete their own)

### Reusing a device after a run

After releasing and reserving a device for another run, call `useDevice` as usual.
If its remote endpoint is still open, Mercury reuses it without restarting it
and sends a connection-start confirmation for the new request. This applies
whether the previous test run passed or failed.

A `504` with `failed to connect to device` means that no connection-start
confirmation arrived within 20 seconds after joining the group. An `Available`
device in the UI does not guarantee this confirmation: availability and the
remote connection are separate states.

### Capture devices

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?amount=1&timeout=600&run=my-run&type=ios&need_amount=true"
```

Common query params:

- `amount` required (unless `serials` is provided)
- `timeout` required, `60..10800` seconds — an inactivity lease, not a hard stop: while a device taken with `useDevice` stays in the run (ADB/WDA traffic keeps its lease alive), the run stays `Running` past this time until you release it. A run is closed automatically only when its devices stop reporting for ~90 s or, if no device was ever taken, at the timeout
- `run` required (run id/name) — **this is the name shown on the Builds page**, so pick something readable like `nightly-regression-2026-07-19` or your CI build number
- `project` optional — groups runs under a project header on the Builds page; pass the name of the project you are running (e.g. `project=MY_PROJECT`). Every execution (today's run, tomorrow's run) stays a separate row under it
- `runUrl` optional — link to your CI pipeline/job; the run name on the Builds page becomes a clickable link to it
- `type` optional (`android`, `ios` or `tvos`) — **always set this for platform-specific runs**; without it any free device (including the other platforms) can be picked. `tvos` picks Apple TVs, which `ios` leaves out; Android TVs are `android`. LG TVs (`webos`) and Rokus (`roku`) have no Appium, so a run gets one only by this type or by serial, and `useDevice` refuses them
- `serials` optional — comma-separated serial list to reserve **specific devices**; takes precedence over `amount` and the other filters. All listed devices must be free, otherwise the call fails with 409. The response still returns the `group.id` to use for release.
- `need_amount` optional strict count
- `abi`, `model`, `sdk`, `version` optional filters

Reserve specific devices by serial:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?timeout=600&run=my-run&serials=SERIAL_A,SERIAL_B"
# → response contains group.id → release with DELETE /api/v1/autotests?group=<group.id>
```

Only free devices are given out, each to one run, also when many pipelines ask
at the same moment. A device that somebody has booked for a time before
`timeout` is over is not picked by `amount`; asked for by serial, the answer is
a 403 with the reason.

Important: non-admin users are limited to **2 devices** per run, also with `addDevices`.

### Install an app

`url` is any `http(s)` address that the machine of the device can open, or the
address of an upload to Mercury. The token is sent to Mercury's own storage
only, never to another server.

```bash
# Optional: upload the app first. The answer has its address in resources.file.href
curl -H "Authorization: Bearer YOUR_TOKEN" -F "file=@app.apk" \
  "https://YOUR_DOMAIN/s/upload/apk"

curl -X POST -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"url": "https://ci.example.com/app.apk", "installFlags": ["-r", "-g"]}' \
  "https://YOUR_DOMAIN/api/v1/autotests/install/SERIAL"
```

The answer comes when the device is done: `200` installed, `400` with the
device's reason, `403` the device is not yours or not available, `404` unknown
device, `504` no answer. `installFlags` are for Android (`adb install`).

### Track runs in the UI (Builds page)

Every capture call automatically creates a run record. Open **Builds** in the top navigation (between **Devices** and **Settings**) to see it — no extra integration is needed.

What you see per run:

- **Status chip**: `Running` (green), `Finished` (gray), `Failed` (red — device capture failed)
- **Run name** (`run` param); clickable when `runUrl` was provided
- **Owner**, **start time**, **end time** (or `In progress`), **duration**
- **Device chips**: model + platform/OS version for every captured device

While a run is `Running`, its device chips turn green with a camera icon — click one to **watch the automation live** on the device screen. When the run finishes (release call or timeout), the chips become inactive and the record stays as history.

`Finished` means the reservation closed (explicit release or timeout); it is
**not** a test-pass assertion. Test success or failure comes from the test
process exit code and assertions. A failed test can still appear as `Finished`
after cleanup releases the group or its timeout expires. To surface the test
outcome on this page, report `result=passed|failed` on the release call — it
renders as a separate **PASSED**/**FAILED** badge.

Example with a good run name and CI link:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?amount=2&timeout=900&run=nightly-regression-${CI_BUILD_NUMBER}&runUrl=${CI_JOB_URL}&type=android&need_amount=true"
```

Visibility and cleanup:

- Admins see all runs; regular users see only their own.
- Runs can be deleted from the UI (trash icon per row, **Clear history** for bulk) or via `DELETE /api/v1/builds/{id}`. Active runs cannot be deleted.
- Runs older than **30 days** are cleaned up automatically. Configure with the `BUILDS_RETENTION_DAYS` environment variable on the API unit (`0` disables cleanup).

### Release devices

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID"
```

Optionally report the test outcome with `result=passed|failed`; it is shown as
a **PASSED**/**FAILED** badge next to the status chip on the Builds page:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID&result=passed"
```

Runs released without `result` (or closed by timeout) show no badge. The Ruby
examples report it automatically from the script outcome.

Release waits for each active device in the run to acknowledge remote disconnect
and leaving automation mode before deleting its reservation and finishing the
build. A device already released, or now owned by another run, is left alone.
If a device is unavailable or cleanup fails, the endpoint returns an error and
keeps that group's reservation and build open so the same release can be retried.
A successful `200 Deleted (groups)` no longer means only a database deletion.

### Scenario results on the Builds page

Report per-scenario outcomes and they appear under the run (expandable list
with status, duration, and failure message). The list replaces the previous
one, so send the full set once at the end of the run (e.g. from a Cucumber
`at_exit`/after-suite hook):

```bash
curl -X PUT -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"scenarios":[
    {"name":"Login with valid user","status":"passed","durationSec":12.4,"serial":"R5CY10QZK2"},
    {"name":"Checkout with voucher","status":"failed","error":"button not found","serial":"R5CY10QZK2"},
    {"name":"Guest flow","status":"skipped"}
  ]}' \
  "https://YOUR_DOMAIN/api/v1/builds/GROUP_ID/scenarios"
```

- `GROUP_ID` is the same id returned by the reserve call (max 500 scenarios per run).
- `serial` is optional: the reserved device that ran the scenario. The build page shows it next to the scenario, which helps when one run uses several devices.
- The run badge is derived automatically from the scenarios when `result` was not sent on release: any `failed` scenario → **FAILED**, otherwise **PASSED**.
- `GET /api/v1/builds/{id}` returns the full scenario list (owner or admin).
- Combined with `project`, this gives the hierarchy **project → runs per day → scenarios**.

### Python Android end-to-end example (both Appium topologies)

```python
import subprocess

import requests
from appium import webdriver
from appium.options.android import UiAutomator2Options

BASE = "http://YOUR_DOMAIN"           # Mercury API; http, because clients reject the self-signed certificate
APPIUM = "http://YOUR_DOMAIN/appium"   # Topology A: Mercury's Appium (it runs adb connect)
# APPIUM = "http://127.0.0.1:4723"    # Topology B: Appium on this machine
TOKEN = "YOUR_TOKEN"
headers = {"Authorization": f"Bearer {TOKEN}"}

# 1) Reserve — 'run' is the name shown on the Builds page
capture = requests.get(
    f"{BASE}/api/v1/autotests",
    headers=headers,
    params={
        "amount": 1,
        "timeout": 600,
        "run": "ci-run-001",
        "runUrl": "https://ci.example/job/123",  # optional, clickable on Builds
        "type": "android",
        "need_amount": True,
    },
    timeout=30,
)
capture.raise_for_status()
group = capture.json()["group"]
group_id = group["id"]
serial = group["devices"][0]["serial"]

try:
    # 2) Put the device in automation mode and get the connect address
    use = requests.post(
        f"{BASE}/api/v1/autotests/useDevice",
        headers=headers,
        json={"serial": serial},
        timeout=30,
    )
    use.raise_for_status()
    remote = use.json()["remoteConnectUrl"]

    # 3) Attach ADB — only for your own Appium (Topology B); Mercury's Appium
    #    connects by itself. Register this machine's adbkey.pub under
    #    Settings -> Keys -> ADB Keys first.
    if APPIUM.startswith("http://127.0.0.1"):
        subprocess.run(["adb", "connect", remote], check=True)

    # 4) Appium session — while this runs, the run shows as "Running" on Builds
    options = UiAutomator2Options()
    options.udid = remote
    options.new_command_timeout = 300
    options.no_reset = True
    driver = webdriver.Remote(APPIUM, options=options)
    try:
        print(driver.current_activity)
        # ... your tests ...
    finally:
        driver.quit()
finally:
    # 5) Release — flips the run to "Finished" on Builds. This means the
    #    reservation closed; test pass/fail still comes from assertions/exit.
    requests.delete(
        f"{BASE}/api/v1/autotests",
        headers=headers,
        params={"group": group_id},
        timeout=30,
    ).raise_for_status()
```

## Ruby Examples (single + parallel runs)

Ready-to-run Ruby scripts live in the repo — click to open:

- [examples/automation-ruby/mercury_client.rb](../examples/automation-ruby/mercury_client.rb) — shared client (`reserve` / `use_device` / `release`), plain Ruby stdlib, no gems
- [examples/automation-ruby/single_run.rb](../examples/automation-ruby/single_run.rb) — **single run**: reserve 1 device (by filter or by serial), connect, run tests, release
- [examples/automation-ruby/parallel_run.rb](../examples/automation-ruby/parallel_run.rb) — **parallel run**: reserve N devices in one group, drive each in its own thread, release once
- [examples/automation-ruby/settings_test_pass.rb](../examples/automation-ruby/settings_test_pass.rb) — **passing Appium scenario**: open Settings, tap General, verify, PASS
- [examples/automation-ruby/settings_test_fail.rb](../examples/automation-ruby/settings_test_fail.rb) — **failing Appium scenario**: looks for a nonexistent menu, exits 1, device still released
- [examples/automation-ruby/test_mercury_client.rb](../examples/automation-ruby/test_mercury_client.rb) — local contract tests for API requests, platform detection, single/parallel flows, and cleanup (no farm/device required)
- [examples/automation-ruby/README.md](../examples/automation-ruby/README.md) — environment variables and quick start

```bash
export MERCURY_BASE_URL=https://YOUR_DOMAIN
export MERCURY_TOKEN=...              # keep it out of source control
export MERCURY_TYPE=android           # recommended for filtered platform-specific runs

ruby examples/automation-ruby/single_run.rb                       # single run
MERCURY_AMOUNT=2 ruby examples/automation-ruby/parallel_run.rb    # parallel run
# specific devices instead of filters:
MERCURY_SERIALS=SERIAL_A,SERIAL_B ruby examples/automation-ruby/parallel_run.rb
```

Both scripts print the `remoteConnectUrl` per device (Android: `adb connect`,
iOS: `appium:webDriverAgentUrl`), keep the run visible as `Running` on the
**Builds** page, and always release the group in an `ensure` block.
When `MERCURY_TYPE` is omitted (for example with `MERCURY_SERIALS`), the Ruby
scripts detect Android/iOS from the reserved device metadata.

## Java Examples (single + parallel runs)

Same flow in Java 17 + Maven (Appium `java-client` + `gson`) — click to open:

- [examples/automation-java/README.md](../examples/automation-java/README.md) — quick start and file list
- [examples/automation-java/src/main/java/mercury/MercuryClient.java](../examples/automation-java/src/main/java/mercury/MercuryClient.java) — shared client
- [examples/automation-java/src/main/java/mercury/SingleRun.java](../examples/automation-java/src/main/java/mercury/SingleRun.java) — **single run**
- [examples/automation-java/src/main/java/mercury/ParallelRun.java](../examples/automation-java/src/main/java/mercury/ParallelRun.java) — **parallel run** (thread pool)
- [examples/automation-java/src/main/java/mercury/SettingsTestPass.java](../examples/automation-java/src/main/java/mercury/SettingsTestPass.java) / [SettingsTestFail.java](../examples/automation-java/src/main/java/mercury/SettingsTestFail.java) — passing + failing Appium scenarios

```bash
cd examples/automation-java
mvn -q compile exec:java -Dexec.mainClass=mercury.SingleRun
MERCURY_AMOUNT=2 mvn -q compile exec:java -Dexec.mainClass=mercury.ParallelRun
```

## Playwright Examples (Android only)

Playwright's experimental `_android` API drives Chrome on the device over adb —
no Appium needed, but **Android only** (use the Appium examples for iOS):

- [examples/automation-playwright/README.md](../examples/automation-playwright/README.md) — quick start, requirements
- [examples/automation-playwright/mercury-client.mjs](../examples/automation-playwright/mercury-client.mjs) — shared client (Node 18+, zero deps)
- [examples/automation-playwright/single-run.mjs](../examples/automation-playwright/single-run.mjs) — **single run**
- [examples/automation-playwright/parallel-run.mjs](../examples/automation-playwright/parallel-run.mjs) — **parallel run** (`Promise.all`)
- [examples/automation-playwright/web-test-pass.mjs](../examples/automation-playwright/web-test-pass.mjs) / [web-test-fail.mjs](../examples/automation-playwright/web-test-fail.mjs) — passing + failing Chrome scenarios

```bash
cd examples/automation-playwright && npm install
node single-run.mjs
MERCURY_AMOUNT=2 node parallel-run.mjs
```

## Azure Pipeline Example (Ruby + Mercury)

```yaml
trigger:
- main

pool:
  vmImage: 'macOS-latest'

variables:
  MERCURY_BASE_URL: 'https://YOUR_DOMAIN'
  # Topology A: Mercury's Appium (no Appium on the agent)
  APPIUM_URL: 'http://YOUR_DOMAIN/appium'
  # Topology B: Appium on the CI agent -- use the "Start local Appium" step and:
  #   APPIUM_URL: 'http://127.0.0.1:4723'

steps:
- task: UseRubyVersion@0
  inputs:
    versionSpec: '3.2'

- script: |
    gem install bundler
    bundle install
  displayName: Install Ruby dependencies

# Topology B only (skip with Mercury's Appium): install and start Appium on the CI agent
- script: |
    npm install -g appium
    appium driver install uiautomator2
    appium --address 127.0.0.1 --port 4723 &
    sleep 5
  displayName: Start local Appium

- script: ruby examples/automation-ruby/single_run.rb
  displayName: Run Ruby mobile tests on Mercury
  env:
    MERCURY_BASE_URL: $(MERCURY_BASE_URL)
    MERCURY_TOKEN: $(MERCURY_TOKEN)
    MERCURY_TYPE: android
    APPIUM_URL: $(APPIUM_URL)
```

For multi-device pipelines switch the script to
[examples/automation-ruby/parallel_run.rb](../examples/automation-ruby/parallel_run.rb)
and set `MERCURY_AMOUNT` (or `MERCURY_SERIALS`).

Store `MERCURY_TOKEN` as a secret variable.

---

## Türkçe

### Genel resim

Mercury bir **cihaz broker'ıdır**. Appium WebDriver sunucusudur:
`http://YOUR_DOMAIN/appium` adresindeki **Mercury'nin Appium'unu** (Topoloji A)
kullanın ya da **test runner'ında** kendi Appium'unuzu çalıştırın (Topoloji B).
Test istemcisi ile Appium farklı makinelerde olabilir.

1. **Cihaz ayır**: `GET /api/v1/autotests?run=ISIM&...` — `run` adı **Builds** sayfasında görünen isimdir.
2. **Bağlan**: her cihaz için `POST /api/v1/autotests/useDevice` → `remoteConnectUrl` (Android'de `adb connect`, iOS'ta `appium:webDriverAgentUrl`).
3. **Testleri `APPIUM_URL`'deki Appium üzerinden koştur**: Mercury'nin Appium'u
   (`http://YOUR_DOMAIN/appium`) veya runner'da başlattığın sunucu
   (`appium --address 127.0.0.1 --port 4723`).

4. **Serbest bırak**: `finally`/cleanup adımında `DELETE /api/v1/autotests?group=GROUP_ID`.

3. adım sürerken koşum Builds sayfasında `Çalışıyor` olarak görünür ve cihaz
ekranları canlı izlenebilir.

### Appium nerede çalıştırılır? (iki topoloji)

Farm UI `https://YOUR_DOMAIN/#/` adresindeyse:

| Amaç | Adres |
| --- | --- |
| Mercury UI (tarayıcı) | `https://YOUR_DOMAIN/#/` |
| Mercury REST API (ayır/bırak) | `https://YOUR_DOMAIN/api/v1/...` |
| Mercury'nin Appium sunucusu (WebDriver) | `http://YOUR_DOMAIN/appium` — 80 portunda düz HTTP |

**Topoloji A — Mercury'nin Appium'u (önerilen)**

Her Mercury Mac'i XCUITest ve UiAutomator2 sürücüleriyle yönetilen bir Appium
sunucusu çalıştırır ([Appium](./appium-integration.md#türkçe)). Herhangi bir
makinedeki test kodu `APPIUM_URL=http://YOUR_DOMAIN/appium` kullanır; runner'a
başka bir şey kurulmaz.

- **Android:** `remoteConnectUrl`'i `appium:udid` olarak ver. Mercury'nin Appium'u
  `adb connect`'i kendisi yapar ve oturum bitince bağlantıyı keser. Mercury kendi
  Mac'inin ADB anahtarına güvenir; cihazı ayıran hesaba anahtar eklemek gerekmez.
- **iOS:** WDA adresini `appium:webDriverAgentUrl` olarak ver. Mercury çıplak
  `HOST:PORT` döndürebilir; yalnız şema yoksa `http://HOST:PORT` biçimine getir.
  Ruby yardımcı bunu otomatik yapar.
- `https://` (istemciler self-signed sertifikayı reddeder) veya `4723` portu
  (yalnızca Mercury Mac'inde açık) kullanma.

**Topoloji B — Appium test makinesinde**

Appium'u ve sürücüsünü kendi bilgisayarına veya CI agent'ına kur ve
`APPIUM_URL=http://127.0.0.1:4723` kullan. Android'de `adb connect
$REMOTE_CONNECT_URL` o runner'da çalışmalı ve runner'ın `~/.android/adbkey.pub`
anahtarı **Settings → Keys → ADB Keys** altında kayıtlı olmalıdır. Oturumu
`adb -s $REMOTE_CONNECT_URL get-state` `device` dediğinde aç; aşağıdaki örnekler
bunu bekler.

Rezervasyon (`run`, `runUrl`) ve bırakma çağrıları her iki topolojide de
aynıdır; koşumlar her durumda **Builds** sayfasında görünür.

### Temel URL ve Kimlik Doğrulama

> **Self-signed sertifika:** Mercury kendi HTTPS sertifikasını üretir; script'ler ve test istemcileri bunu reddeder (`CERTIFICATE_VERIFY_FAILED`). Script'lerden aynı API'yi `http://YOUR_DOMAIN` üzerinden çağırın ya da sertifikayı istemcide güvenilir yapın.

Tüm istekler bearer token ile yapılır:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" https://YOUR_DOMAIN/api/v1/user
```

### Ana otomasyon endpointleri

- `GET /api/v1/autotests` → test koşusu için cihaz ayırır
- `DELETE /api/v1/autotests?group=<groupId>` → ayrılan cihazları bırakır; virgülle ayrılmış birkaç id, birkaç koşumu birden bırakır (yalnız hepsi bitmişse `404`)
- `GET /api/v1/autotests/{id}/addDevices` → devam eden koşuma cihaz ekler; aşağıdaki filtrelerle `amount` ya da `serials` alır
- `POST /api/v1/autotests/useDevice` → cihazı automation kullanımına alır ve `remoteConnectUrl` döner
- `POST /api/v1/autotests/install/{serial}` → kullandığın ya da ayırdığın cihaza uygulama kurar ([aşağıda](#uygulama-kurma))
- `GET /api/v1/builds` → otomasyon koşumlarını listeler (**Builds** sayfasındaki koşum geçmişi)
- `DELETE /api/v1/builds/{id}` → biten bir koşumu siler (sahibi veya admin)
- `DELETE /api/v1/builds` → biten koşumları toplu siler (admin hepsini, kullanıcı kendisininkini)

### Koşum sonrasında cihazı tekrar kullanma

Cihazı bırakıp yeni bir koşum için ayırdıktan sonra normal şekilde `useDevice`
çağırın. Remote bağlantı hâlâ açıksa Mercury bağlantıyı yeniden başlatmadan
kullanır ve yeni istek için bağlantı başlatma onayı gönderir. Önceki test
koşumunun başarılı veya başarısız olması bu davranışı değiştirmez.

`failed to connect to device` açıklamalı bir `504`, gruba katıldıktan sonraki
20 saniyede bağlantı başlatma onayının gelmediğini belirtir. UI'da cihazın
`Available` görünmesi bu onayın geleceğini garanti etmez: kullanılabilirlik ve
remote bağlantı ayrı durumlardır.

### Cihaz ayırma örneği

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?amount=1&timeout=600&run=my-run&type=ios&need_amount=true"
```

Sık kullanılan parametreler:

- `amount` zorunlu (`serials` verilmediyse)
- `timeout` zorunlu, `60..10800` saniye — kesin bitiş değil, hareketsizlik süresidir: `useDevice` ile alınan cihaz koşumda kaldığı sürece (ADB/WDA trafiği lease'i canlı tutar) koşum bu süreden sonra da release edilene kadar `Çalışıyor` kalır. Koşum ancak cihazları ~90 sn boyunca sinyal göndermeyi bırakınca ya da hiç cihaz alınmadıysa timeout dolunca otomatik kapanır
- `run` zorunlu (koşu adı/id) — **Builds sayfasında görünecek isim budur**; `nightly-regression-2026-07-19` veya CI build numarası gibi okunaklı bir değer seç
- `project` opsiyonel — koşumları Builds sayfasında proje başlığı altında gruplar; koştuğun projenin adını gönder (örn. `project=PROJE_ADIN`). Her koşum (bugünkü, yarınki) o başlık altında ayrı satır kalır
- `runUrl` opsiyonel — CI pipeline/job linki; Builds sayfasındaki koşum adı bu linke tıklanabilir olur
- `type` opsiyonel (`android`, `ios` veya `tvos`) — **platforma özel koşularda mutlaka ver**; verilmezse boştaki herhangi bir cihaz (diğer platformlar dahil) seçilebilir. `tvos` Apple TV'leri seçer, `ios` onları kapsamaz; Android TV'ler `android` sayılır. LG TV (`webos`) ve Roku'da (`roku`) Appium yoktur; bu yüzden koşuma yalnızca bu tip ya da serial verilirse girerler, `useDevice` de onları reddeder
- `serials` opsiyonel — **belirli cihazları** ayırmak için virgülle ayrılmış serial listesi; `amount` ve diğer filtrelerden önceliklidir. Listedeki tüm cihazlar boşta olmalıdır, aksi halde çağrı 409 döner. Yanıtta release için kullanılacak `group.id` yine döner.
- `need_amount` opsiyonel (tam sayı zorlaması)
- `abi`, `model`, `sdk`, `version` opsiyonel filtre

Serial ile belirli cihaz ayırma:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?timeout=600&run=my-run&serials=SERIAL_A,SERIAL_B"
# → yanıttaki group.id ile bırak: DELETE /api/v1/autotests?group=<group.id>
```

Yalnızca boştaki cihazlar verilir ve her cihaz tek bir koşuma gider; birçok
pipeline aynı anda istese de böyledir. Birinin `timeout` dolmadan önceki bir
saate ayırdığı cihaz `amount` ile seçilmez; serial ile istenirse nedenini
söyleyen bir 403 döner.

Not: admin olmayan kullanıcılar koşum başına en fazla **2 cihaz** alabilir, `addDevices` ile de.

### Uygulama kurma

`url`, cihazın bağlı olduğu makinenin açabildiği herhangi bir `http(s)` adresi
ya da Mercury'ye yüklenen bir dosyanın adresidir. Token yalnızca Mercury'nin
kendi deposuna gönderilir, başka bir sunucuya gitmez.

```bash
# İsteğe bağlı: önce uygulamayı yükle. Adresi yanıtta resources.file.href içindedir
curl -H "Authorization: Bearer YOUR_TOKEN" -F "file=@app.apk" \
  "https://YOUR_DOMAIN/s/upload/apk"

curl -X POST -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"url": "https://ci.example.com/app.apk", "installFlags": ["-r", "-g"]}' \
  "https://YOUR_DOMAIN/api/v1/autotests/install/SERIAL"
```

Yanıt, cihaz işi bitirince gelir: `200` kuruldu, `400` cihazın söylediği neden,
`403` cihaz sende değil ya da kullanılamıyor, `404` bilinmeyen cihaz, `504`
yanıt yok. `installFlags` Android içindir (`adb install`).

### Koşumları UI'dan izleme (Builds sayfası)

Her cihaz ayırma çağrısı otomatik olarak bir koşum kaydı oluşturur. Üst menüde **Builds** sekmesini aç (**Devices** ile **Settings** arasında) — ekstra entegrasyon gerekmez.

Her koşum satırında görünenler:

- **Durum rozeti**: `Çalışıyor` (yeşil), `Tamamlandı` (gri), `Başarısız` (kırmızı — cihaz alınamadı)
- **Koşum adı** (`run` parametresi); `runUrl` gönderildiyse tıklanabilir
- **Sahibi**, **başlangıç**, **bitiş** (veya `Devam ediyor`), **süre**
- **Cihaz chip'leri**: alınan her cihazın modeli + platform/OS sürümü

Koşum `Çalışıyor` durumundayken cihaz chip'leri kamera ikonlu yeşile döner — tıklayınca otomasyonu **cihaz ekranından canlı izlersin**. Koşum bitince (release çağrısı veya timeout) chip'ler pasifleşir, kayıt geçmişte kalır.

`Tamamlandı` yalnız rezervasyonun kapandığını (açık release veya timeout)
gösterir; test assertion'ının geçtiği anlamına **gelmez**. Test sonucu process
exit code'u ve assertion'lardan gelir. Başarısız test cleanup'ta grubu
bıraktığında veya timeout dolduğunda Builds kaydı yine `Tamamlandı` görünebilir.
Test sonucunu bu sayfada göstermek için release çağrısında
`result=passed|failed` raporla — ayrı bir **PASSED**/**FAILED** rozeti olarak
görünür.

İyi bir koşum adı ve CI linki ile örnek:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?amount=2&timeout=900&run=nightly-regression-${CI_BUILD_NUMBER}&runUrl=${CI_JOB_URL}&type=android&need_amount=true"
```

Görünürlük ve temizlik:

- Admin tüm koşumları, normal kullanıcı sadece kendi koşumlarını görür.
- Koşumlar UI'dan silinebilir (satırda çöp kutusu, toplu için **Geçmişi temizle**) veya `DELETE /api/v1/builds/{id}` ile. Aktif koşan build silinemez.
- **30 günden** eski koşumlar otomatik temizlenir. API unit'inde `BUILDS_RETENTION_DAYS` ortam değişkeniyle ayarlanır (`0` kapatır).

### Cihazları bırakma

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID"
```

İsteğe bağlı olarak test sonucunu `result=passed|failed` ile raporla; Builds
sayfasında durum rozetinin yanında **PASSED**/**FAILED** rozeti olarak görünür:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "https://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID&result=passed"
```

`result` verilmeden bırakılan (veya timeout ile kapanan) koşumlarda rozet
görünmez. Ruby örnekleri sonucu script çıktısından otomatik raporlar.

### Builds sayfasında senaryo sonuçları

Senaryo bazında sonuç raporla; koşumun altında açılır liste olarak görünür
(durum, süre ve hata mesajıyla). Liste öncekini değiştirir; bu yüzden koşum
sonunda tam seti tek seferde gönder (örn. Cucumber `at_exit`/after-suite hook):

```bash
curl -X PUT -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"scenarios":[
    {"name":"Geçerli kullanıcıyla giriş","status":"passed","durationSec":12.4,"serial":"R5CY10QZK2"},
    {"name":"Kuponla ödeme","status":"failed","error":"buton bulunamadı","serial":"R5CY10QZK2"},
    {"name":"Misafir akışı","status":"skipped"}
  ]}' \
  "https://YOUR_DOMAIN/api/v1/builds/GROUP_ID/scenarios"
```

- `GROUP_ID`, reserve çağrısının döndürdüğü id'dir (koşum başına en fazla 500 senaryo).
- `serial` isteğe bağlıdır: senaryoyu koşan rezerve cihaz. Build sayfası cihazı senaryonun yanında gösterir; bir koşum birden çok cihaz kullandığında işe yarar.
- Release'te `result` gönderilmediyse rozet senaryolardan otomatik türetilir: herhangi bir `failed` senaryo → **FAILED**, yoksa **PASSED**.
- `GET /api/v1/builds/{id}` tam senaryo listesini döndürür (sahibi veya admin).
- `project` ile birlikte hiyerarşi şöyle olur: **proje → günlük koşumlar → senaryolar**.

### Uçtan uca örnekler

İngilizce bölümdeki örnekler her iki topolojiyi de destekler; ortam değişkeniyle seçilir:

- **Python (Android)**: [Python end-to-end example](#python-android-end-to-end-example-both-appium-topologies) — `APPIUM` değişkenini `http://YOUR_DOMAIN/appium` (Topoloji A, Mercury'nin Appium'u) veya `http://127.0.0.1:4723` (Topoloji B) yap.
- **Ruby (hazır script'ler)** — tıklayıp aç:
  - [examples/automation-ruby/single_run.rb](../examples/automation-ruby/single_run.rb) — **tekli koşum**: 1 cihaz ayır (filtreyle veya serial ile), bağlan, testi koştur, bırak
  - [examples/automation-ruby/parallel_run.rb](../examples/automation-ruby/parallel_run.rb) — **çoklu (paralel) koşum**: N cihazı tek grupta ayır, her cihazı ayrı thread'de koştur, tek sefer bırak
  - [examples/automation-ruby/settings_test_pass.rb](../examples/automation-ruby/settings_test_pass.rb) — **başarılı Appium senaryosu**: Ayarlar'ı aç, Genel'e tıkla, doğrula, PASS
  - [examples/automation-ruby/settings_test_fail.rb](../examples/automation-ruby/settings_test_fail.rb) — **başarısız Appium senaryosu**: olmayan menüyü arar, exit 1; cihaz yine bırakılır
  - [examples/automation-ruby/mercury_client.rb](../examples/automation-ruby/mercury_client.rb) — ortak istemci (`reserve` / `use_device` / `release`), ek gem gerekmez
  - [examples/automation-ruby/test_mercury_client.rb](../examples/automation-ruby/test_mercury_client.rb) — API istekleri, platform algılama, tekli/paralel akış ve cleanup için yerel kontrat testleri (farm/cihaz gerekmez)
  - Kurulum ve ortam değişkenleri: [examples/automation-ruby/README.md](../examples/automation-ruby/README.md)
- **Java (hazır proje)** — aynı akış Java 17 + Maven ile (Appium java-client): [examples/automation-java/README.md](../examples/automation-java/README.md) — tekli [SingleRun.java](../examples/automation-java/src/main/java/mercury/SingleRun.java), çoklu [ParallelRun.java](../examples/automation-java/src/main/java/mercury/ParallelRun.java), başarılı/başarısız senaryolar dahil.
- **Playwright (sadece Android)** — Appium'suz, adb üzerinden cihazdaki Chrome'u sürer: [examples/automation-playwright/README.md](../examples/automation-playwright/README.md) — tekli [single-run.mjs](../examples/automation-playwright/single-run.mjs), çoklu [parallel-run.mjs](../examples/automation-playwright/parallel-run.mjs), başarılı/başarısız web senaryoları dahil. iOS için Appium örneklerine bak.
- **Azure Pipelines**: [Azure Pipeline Example](#azure-pipeline-example-ruby--mercury) — Topoloji A'da Appium CI agent'ta kurulup başlatılır; Topoloji B'de Appium adımları kaldırılıp `APPIUM_URL` farm sunucusuna yönlendirilir.

Her örnekte akış aynıdır: ayır (`run` adı Builds'de görünür) → `useDevice` → Android'de `adb connect` (Appium'un çalıştığı makinede), iOS'ta normalize edilmiş WDA URL → Appium session → `finally` içinde release. Ruby'de `MERCURY_TYPE` verilmezse platform ayrılan cihazın metadata'sından algılanır.
