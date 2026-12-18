# Appium Integration (EN + TR)

This guide explains how to run Appium with Mercury and how to open Appium Inspector after a device is put in `use` mode.

> **Important / Önemli:** Appium Inspector connects to the Appium server you choose: local (`http://127.0.0.1:4723`) or central (`http://APPIUM_HOST:4723`). Mercury's `remoteConnectUrl` is an Android ADB endpoint or iOS WebDriverAgent (WDA) proxy; it is never the Inspector/Appium server address.

Quick navigation / Hızlı erişim:

- [English: Built-in Appium Inspector tab](#built-in-appium-inspector-tab)
- [Türkçe: Yerleşik Appium Inspector sekmesi](#yerleşik-appium-inspector-sekmesi)
- [English: Android + Appium Inspector](#4a-android--appium-inspector)
- [English: iOS + Appium Inspector](#4b-ios--appium-inspector)
- [Türkçe: Android + Appium Inspector](#4a-android--appium-inspector-1)
- [Türkçe: iOS + Appium Inspector](#4b-ios--appium-inspector-1)

---

## English

## Built-in Appium Inspector tab

For finding locators you do not need a local Appium or the desktop Inspector.
Open a device, switch to the **Appium Inspector** tab next to **Info**, and click
**Start Inspector**. Mercury prepares the device (WDA on iOS, the remote ADB
endpoint on Android) and opens Appium Inspector in a new browser tab with the
session already running. Tap and swipe in Inspector to move the device and copy
element locators. **Stop Inspector** ends the Appium session (and WDA on iOS);
leaving the device does the same. On iOS, manual input on Mercury's screen pauses
while Inspector runs. The tab also shows the endpoint and the capabilities for
your own tests.

Mercury serves Inspector from a managed Appium server on the macOS host, reached
through Mercury's own address (`/inspector` and `/appium`). `mercury ios-auto`
and `mercury update` install and update it on iOS hosts. Install it by hand on
Android-only hosts, or to repair it, without sudo:

```bash
~/.mercury-farm/mercury appium      # release installs
bash scripts/install-appium.sh      # source checkouts
```

The script installs Appium 4.1.0, the XCUITest and UiAutomator2 drivers, the
Inspector plugin and Mercury's plugin into `~/.mercury-farm/appium`, and keeps
the server running with the `com.mercury.appium` LaunchAgent (log:
`~/.mercury-farm/appium/appium.log`). Runtime deploys keep it updated.
`--uninstall` removes the LaunchAgent. Android needs the Android SDK on the host
(`~/Library/Android/sdk` or `ANDROID_HOME`). Mercury's plugin runs `adb connect`
for the device. If you registered ADB keys, accept the host's key in Mercury or
add `~/.android/adbkey.pub` of the host in **Settings → Keys**.

Your own tests and the desktop Inspector can use the same server instead of a
local Appium: Remote Host `<MERCURY_DOMAIN>`, Port `80`, Path `/appium`, SSL off
(full URL `http://<MERCURY_DOMAIN>/appium`). Do not use port `4723`, which is only
open on the Mercury Mac, or `https://`: test clients reject Mercury's self-signed
certificate with `CERTIFICATE_VERIFY_FAILED`.
Use the capabilities from steps 4A/4B with the `remoteConnectUrl` of step 3.

Like the WDA and ADB endpoints, the managed Appium server has no separate
login; anyone who can reach Mercury can use it.

## Core idea

Mercury is the device broker and control plane. Appium is a separate server and
may run locally or on a central farm host. Appium Inspector/test code is the
client and may run on another machine.

| Connection | Android | iOS |
| --- | --- | --- |
| Inspector connects to | Selected Appium server (`127.0.0.1:4723` or central host) | Selected Appium server (`127.0.0.1:4723` or central host) |
| Mercury returns | ADB endpoint, normally `HOST:PORT` | WDA proxy endpoint, normally `HOST:PORT` |
| `remoteConnectUrl` is used by | `adb connect` and `appium:udid` | `appium:webDriverAgentUrl` |

Flow:

1. Reserve device from Mercury
2. Put device in use / enable remote connect
3. Get `remoteConnectUrl`
4. Prepare the ADB connection (Android) or WDA URL (iOS)
5. Create the session through the selected local or central Appium server
6. Delete the Inspector session and release the Mercury group

Prerequisites:

- `curl` and `jq`
- Appium Inspector from the [official releases](https://github.com/appium/appium-inspector/releases)
- Appium with `uiautomator2` for Android or `xcuitest` for iOS, installed on the **Appium host** (not necessarily the Inspector/test machine)
- ADB, Java, and Android platform tools on the Appium host for Android
- macOS/Xcode on the Appium host and a healthy Mercury iOS provider for iOS

See [Appium Setup](./appium-setup.md) for installation instructions.

---

## 1) Get token

Create token from UI:

- `Settings -> Keys`

Use it as:

```bash
export MERCURY_BASE_URL="https://YOUR_DOMAIN"
export MERCURY_TOKEN="YOUR_TOKEN"
export PLATFORM="android" # android or ios
export RUN_ID="inspector-$(date +%s)"
```

---

## 2) Reserve device for automation

```bash
CAPTURE_RESPONSE="$(curl -sS \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?amount=1&timeout=1800&run=$RUN_ID&type=$PLATFORM&need_amount=true")"

printf '%s\n' "$CAPTURE_RESPONSE" | jq .

GROUP_ID="$(printf '%s' "$CAPTURE_RESPONSE" | jq -r '.group.id')"
DEVICE_SERIAL="$(printf '%s' "$CAPTURE_RESPONSE" | jq -r '.group.devices[0].serial')"

printf 'group=%s\nserial=%s\n' "$GROUP_ID" "$DEVICE_SERIAL"
```

Save `GROUP_ID`; it is required for cleanup. `timeout=1800` reserves the device for 30 minutes. Adjust it to the expected session duration. The `RUN_ID` value becomes the run name on the **Builds** page (see step 6).

---

## 3) Put device in use and get remoteConnectUrl

```bash
USE_RESPONSE="$(curl -sS -X POST \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"serial\":\"$DEVICE_SERIAL\"}" \
  "$MERCURY_BASE_URL/api/v1/autotests/useDevice")"

printf '%s\n' "$USE_RESPONSE" | jq .

REMOTE_CONNECT_URL="$(printf '%s' "$USE_RESPONSE" | jq -r '.remoteConnectUrl')"
printf 'remoteConnectUrl=%s\n' "$REMOTE_CONNECT_URL"
```

The Appium machine must be able to reach this address. Do not paste it into Inspector's **Remote Host** field.

Choose the Appium server separately:

- **Local Appium:** start it on the test machine and use `127.0.0.1:4723`.
- **Central Appium:** use `APPIUM_HOST:4723`; do not install/start Appium on the test machine. The required driver and, for Android, the ADB connection must exist on the central Appium host.

---

## 4A) Android + Appium Inspector

For Android, `remoteConnectUrl` is the Mercury ADB endpoint. It is normally returned as `HOST:ADB_PORT` without `http://`.

Before the first connection, register the **Appium host's** ADB public key in
Mercury under **Settings → Keys → ADB Keys**. For local Appium this is the test
machine's `~/.android/adbkey.pub`; for central Appium it is the central host's
key. The same operation is available through the API:

```bash
ADB_PUBLIC_KEY="$(cat ~/.android/adbkey.pub)" # run/read this on the Appium host
curl -sS -X POST \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$(jq -n --arg publickey "$ADB_PUBLIC_KEY" --arg title "$(hostname)" \
    '{publickey: $publickey, title: $title}')" \
  "$MERCURY_BASE_URL/api/v1/user/adbPublicKeys"
```

Run `adb connect` on the **same machine as Appium**:

```bash
# Local Appium: run directly on this machine
adb connect "$REMOTE_CONNECT_URL"
adb devices -l
adb -s "$REMOTE_CONNECT_URL" get-state

# Central Appium: run remotely on the Appium host instead
ssh user@APPIUM_HOST "adb connect '$REMOTE_CONNECT_URL' && adb -s '$REMOTE_CONNECT_URL' get-state"
```

The exact first-column value shown by `adb devices -l` is the Appium `udid`. The state must be `device`, not `offline` or `unauthorized`.

For local Appium, start it in a separate terminal. For central Appium, skip this
command and verify `curl http://APPIUM_HOST:4723/status` instead:

```bash
appium --address 127.0.0.1 --port 4723
```

Open **New Session** in Appium Inspector and configure the selected Appium server:

| Inspector field | Value |
| --- | --- |
| Remote Host | `127.0.0.1` (local) or `APPIUM_HOST` (central) |
| Remote Port | `4723` |
| Remote Path | `/` |
| SSL | Disabled |

Appium 2 and 3 use `/` by default. Use `/wd/hub` only when Appium was explicitly started with `--base-path /wd/hub`.

Paste this into Inspector's JSON capability editor:

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "devicefarm.example:12010",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Replace `devicefarm.example:12010` with the exact serial from `adb devices -l`. To launch an installed app immediately, add its package and activity:

```json
{
  "appium:appPackage": "com.example.app",
  "appium:appActivity": ".MainActivity"
}
```

Click **Start Session**. Inspector should show the Android screenshot and page source.

---

## 4B) iOS + Appium Inspector

For iOS, `remoteConnectUrl` is Mercury's WebDriverAgent proxy endpoint. Add `http://` only when the API response does not already include a scheme:

```bash
case "$REMOTE_CONNECT_URL" in
  http://*|https://*) WDA_URL="$REMOTE_CONNECT_URL" ;;
  *) WDA_URL="http://$REMOTE_CONNECT_URL" ;;
esac

printf 'WDA URL=%s\n' "$WDA_URL"
curl -sS "${WDA_URL%/}/status" | jq .
```

The status request must return a WDA response. A timeout means routing, firewall, WDA, or the Mercury iOS provider must be fixed first.

For local Appium, start it in a separate terminal. For central Appium, skip this
command and verify `curl http://APPIUM_HOST:4723/status` instead:

```bash
appium --address 127.0.0.1 --port 4723
```

Open **New Session** in Appium Inspector and configure the selected Appium server:

| Inspector field | Value |
| --- | --- |
| Remote Host | `127.0.0.1` (local) or `APPIUM_HOST` (central) |
| Remote Port | `4723` |
| Remote Path | `/` |
| SSL | Disabled |

Paste this into Inspector's JSON capability editor:

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:webDriverAgentUrl": "http://devicefarm.example:18200",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Replace `http://devicefarm.example:18200` with `WDA_URL`. To launch an installed app, add its bundle identifier:

```json
{
  "appium:bundleId": "com.example.app"
}
```

Mercury's iOS provider owns the WDA lifecycle. `appium:webDriverAgentUrl` tells XCUITest to use that existing WDA endpoint. Click **Start Session**; Inspector should show the iOS screenshot and page source.

---

## 5) Release devices after session/tests

First click **Delete Session** in Appium Inspector. For Android, you may then close the ADB bridge:

```bash
adb disconnect "$REMOTE_CONNECT_URL"
```

Finally release the Mercury group:

```bash
curl -sS -X DELETE \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?group=$GROUP_ID"
```

Always put group release in the CI `finally`/cleanup step. Closing Inspector or deleting only the Appium session does not release the Mercury reservation.

---

## 6) Track the run on the Builds page

The `run=$RUN_ID` value used in step 2 automatically creates a record on the
**Builds** page (top navigation, between **Devices** and **Settings**):

- While reserved, the run shows as `Running`; click a green device chip to **watch the device screen live**.
- After the release call (or timeout), the run flips to `Finished` and stays as history with start/end time, duration, and the devices used.
- `Finished` means the reservation closed (explicit release or timeout); it does **not** mean the test assertions passed. Pass/fail comes from the test process exit code and assertions.
- Add `&runUrl=https://ci.example/job/123` to the capture request to make the run name a clickable link to your CI job.
- Old runs are cleaned up automatically after 30 days (`BUILDS_RETENTION_DAYS`); finished runs can also be deleted from the UI.

See [Automation API](./automation-api.md) for details.

---

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Inspector cannot connect to `127.0.0.1:4723` | Confirm the local Appium process is running and Inspector SSL is disabled. |
| Inspector returns `404` or unknown route | Use Remote Path `/`; use `/wd/hub` only with a matching Appium `--base-path`. |
| `Could not find a driver for automationName` | Run `appium driver list --installed` and install `uiautomator2` or `xcuitest`. |
| Android is missing or `offline` | Repeat `adb connect`, inspect `adb devices -l`, and use its exact first-column value as `appium:udid`. |
| `adb connect` says `failed to authenticate` or `unauthorized` | Register the Appium host's `~/.android/adbkey.pub` under **Settings → Keys → ADB Keys**, then reconnect. |
| Android works from the test laptop but central Appium cannot see it | `adb connect` ran on the wrong machine. Run it on the central Appium host (or use the Ruby helper with `MERCURY_ADB_SSH=user@APPIUM_HOST`). |
| iOS WDA status is unreachable | Check the host iOS provider, WDA logs, firewall, and reachability from the Appium machine. |
| XCUITest attempts to build another WDA | Verify `appium:webDriverAgentUrl` and `appium:useNewWDA: false`. |
| Session drops quickly | Increase `appium:newCommandTimeout`, confirm the Mercury group has not expired, and inspect Appium/provider logs. |
| Mercury reports `Device is not responding` | Check `mercury-provider`, `mercury-websocket`, and the host iOS provider when applicable. |

---

## Türkçe

## Yerleşik Appium Inspector sekmesi

Locator bulmak için yerel Appium veya masaüstü Inspector gerekmez. Cihazı açın,
**Info**'nun yanındaki **Appium Inspector** sekmesine geçin ve **Inspector'ı
başlat** düğmesine basın. Mercury cihazı hazırlar (iOS'ta WDA, Android'de uzak
ADB adresi) ve Appium Inspector'ı oturum açılmış olarak yeni bir tarayıcı
sekmesinde açar. Cihazı hareket ettirmek için Inspector'da dokunup kaydırın,
element locator'larını kopyalayın. **Inspector'ı durdur** Appium oturumunu (iOS'ta
WDA'yı da) kapatır; cihazı bırakmak da aynı işi yapar. iOS'ta Inspector açıkken
Mercury ekranındaki manuel giriş durur. Sekme ayrıca kendi testleriniz için
adresi ve capability'leri gösterir.

Mercury, Inspector'ı macOS sunucusundaki yönetilen bir Appium üzerinden Mercury'nin
kendi adresiyle (`/inspector` ve `/appium`) sunar. iOS sunucularında
`mercury ios-auto` ve `mercury update` onu kurar ve günceller. Yalnızca Android
kullanan sunucularda veya onarmak için sudo olmadan elle kurun:

```bash
~/.mercury-farm/mercury appium      # sürüm kurulumları
bash scripts/install-appium.sh      # kaynak kod kurulumları
```

Script Appium 4.1.0, XCUITest ve UiAutomator2 sürücülerini, Inspector eklentisini
ve Mercury eklentisini `~/.mercury-farm/appium` altına kurar ve sunucuyu
`com.mercury.appium` LaunchAgent'ı ile çalışır tutar (günlük:
`~/.mercury-farm/appium/appium.log`). Runtime güncellemeleri onu da günceller.
`--uninstall` LaunchAgent'ı kaldırır. Android için sunucuda Android SDK gerekir
(`~/Library/Android/sdk` veya `ANDROID_HOME`). Mercury eklentisi cihaz için
`adb connect` çalıştırır. ADB anahtarı kaydettiyseniz sunucunun anahtarını
Mercury'de kabul edin veya sunucudaki `~/.android/adbkey.pub` dosyasını
**Settings → Keys** altına ekleyin.

Kendi testleriniz ve masaüstü Inspector, yerel Appium yerine aynı sunucuyu
kullanabilir: Remote Host `<MERCURY_DOMAIN>`, Port `80`, Path `/appium`, SSL kapalı
(tam adres `http://<MERCURY_DOMAIN>/appium`). Yalnızca Mercury Mac'inde açık olan
`4723` portunu veya `https://` kullanmayın: test istemcileri Mercury'nin
self-signed sertifikasını `CERTIFICATE_VERIFY_FAILED` hatasıyla reddeder.
3. adımdaki `remoteConnectUrl` ile 4A/4B adımlarındaki capability'leri kullanın.

WDA ve ADB adresleri gibi yönetilen Appium sunucusunun da ayrı bir girişi yoktur;
Mercury'ye erişebilen herkes kullanabilir.

## Temel mantık

Mercury cihaz rezervasyonunu ve erişim köprüsünü yönetir. Appium ayrı bir
sunucudur; lokal veya merkezi farm hostunda çalışabilir. Appium Inspector/test
kodu istemcidir ve başka bir makinede çalışabilir.

| Bağlantı | Android | iOS |
| --- | --- | --- |
| Inspector nereye bağlanır? | Seçilen Appium sunucusu (`127.0.0.1:4723` veya merkezi host) | Seçilen Appium sunucusu (`127.0.0.1:4723` veya merkezi host) |
| Mercury ne döndürür? | Genellikle `HOST:PORT` biçiminde ADB adresi | Genellikle `HOST:PORT` biçiminde WDA proxy adresi |
| `remoteConnectUrl` nerede kullanılır? | `adb connect` ve `appium:udid` | `appium:webDriverAgentUrl` |

Akış:

1. Mercury’den cihaz ayır
2. Cihazı `use` moduna al
3. `remoteConnectUrl` al
4. Android için ADB bağlantısını veya iOS için WDA URL’sini hazırla
5. Seçilen lokal veya merkezi Appium üzerinden session oluştur
6. Inspector session’ını sil ve Mercury grubunu serbest bırak

Ön koşullar:

- `curl` ve `jq`
- [Resmî sürümler](https://github.com/appium/appium-inspector/releases) sayfasından Appium Inspector
- **Appium hostunda** Android için `uiautomator2`, iOS için `xcuitest` driver'ı kurulmuş Appium (Inspector/test makinesinde olması şart değildir)
- Android için Appium hostunda ADB, Java ve Android platform tools
- iOS için Appium hostunda macOS/Xcode ve çalışan Mercury iOS provider

Kurulum adımları için [Appium Setup](./appium-setup.md) dokümanına bak.

---

## 1) Token al

UI’dan token üret:

- `Settings -> Keys`

Kullanım:

```bash
export MERCURY_BASE_URL="https://YOUR_DOMAIN"
export MERCURY_TOKEN="YOUR_TOKEN"
export PLATFORM="android" # android veya ios
export RUN_ID="inspector-$(date +%s)"
```

---

## 2) Otomasyon için cihaz ayır

```bash
CAPTURE_RESPONSE="$(curl -sS \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?amount=1&timeout=1800&run=$RUN_ID&type=$PLATFORM&need_amount=true")"

printf '%s\n' "$CAPTURE_RESPONSE" | jq .

GROUP_ID="$(printf '%s' "$CAPTURE_RESPONSE" | jq -r '.group.id')"
DEVICE_SERIAL="$(printf '%s' "$CAPTURE_RESPONSE" | jq -r '.group.devices[0].serial')"

printf 'group=%s\nserial=%s\n' "$GROUP_ID" "$DEVICE_SERIAL"
```

`GROUP_ID` değerini sakla; cihazı serbest bırakırken gerekecek. `timeout=1800`, cihazı 30 dakika ayırır. Bu değeri beklenen session süresine göre değiştir. `RUN_ID` değeri **Builds** sayfasındaki koşum adı olur (bkz. 6. adım).

---

## 3) Cihazı use et ve remoteConnectUrl al

```bash
USE_RESPONSE="$(curl -sS -X POST \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"serial\":\"$DEVICE_SERIAL\"}" \
  "$MERCURY_BASE_URL/api/v1/autotests/useDevice")"

printf '%s\n' "$USE_RESPONSE" | jq .

REMOTE_CONNECT_URL="$(printf '%s' "$USE_RESPONSE" | jq -r '.remoteConnectUrl')"
printf 'remoteConnectUrl=%s\n' "$REMOTE_CONNECT_URL"
```

Appium’un çalıştığı makine bu adrese erişebilmelidir. Bu değeri Inspector’daki **Remote Host** alanına yazma.

Appium sunucusunu ayrıca seç:

- **Lokal Appium:** test makinesinde başlat ve `127.0.0.1:4723` kullan.
- **Merkezi Appium:** `APPIUM_HOST:4723` kullan; test makinesine Appium kurup başlatma. Gerekli driver ve Android için ADB bağlantısı merkezi Appium hostunda olmalıdır.

---

## 4A) Android + Appium Inspector

Android’de `remoteConnectUrl`, Mercury ADB adresidir. Normalde `http://` olmadan `HOST:ADB_PORT` biçiminde döner.

İlk bağlantıdan önce **Appium hostunun** ADB public key'ini Mercury'de
**Settings → Keys → ADB Keys** altında kaydet. Lokal Appium'da bu test
makinesinin, merkezi Appium'da merkezi hostun `~/.android/adbkey.pub`
anahtarıdır. Aynı işlem API ile de yapılabilir:

```bash
ADB_PUBLIC_KEY="$(cat ~/.android/adbkey.pub)" # Appium hostunda çalıştır/oku
curl -sS -X POST \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$(jq -n --arg publickey "$ADB_PUBLIC_KEY" --arg title "$(hostname)" \
    '{publickey: $publickey, title: $title}')" \
  "$MERCURY_BASE_URL/api/v1/user/adbPublicKeys"
```

`adb connect` komutunu **Appium ile aynı makinede** çalıştır:

```bash
# Lokal Appium: doğrudan bu makinede
adb connect "$REMOTE_CONNECT_URL"
adb devices -l
adb -s "$REMOTE_CONNECT_URL" get-state

# Merkezi Appium: komutu Appium hostunda çalıştır
ssh user@APPIUM_HOST "adb connect '$REMOTE_CONNECT_URL' && adb -s '$REMOTE_CONNECT_URL' get-state"
```

`adb devices -l` çıktısının ilk sütunundaki değer Appium `udid` değeridir. Durum `offline` veya `unauthorized` değil, `device` olmalıdır.

Lokal Appium'da ayrı bir terminalde başlat. Merkezi Appium'da bu komutu atla ve
`curl http://APPIUM_HOST:4723/status` ile uzak sunucuyu doğrula:

```bash
appium --address 127.0.0.1 --port 4723
```

Appium Inspector’da **New Session** ekranını aç ve seçilen Appium server alanlarını doldur:

| Inspector alanı | Değer |
| --- | --- |
| Remote Host | `127.0.0.1` (lokal) veya `APPIUM_HOST` (merkezi) |
| Remote Port | `4723` |
| Remote Path | `/` |
| SSL | Kapalı |

Appium 2 ve 3 varsayılan olarak `/` kullanır. `/wd/hub` yalnızca Appium açıkça `--base-path /wd/hub` ile başlatıldıysa kullanılmalıdır.

Inspector’ın JSON capability editor’üne şunu yapıştır:

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "devicefarm.example:12010",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

`devicefarm.example:12010` yerine `adb devices -l` çıktısındaki serial değerini aynen yaz. Kurulu bir uygulamayı doğrudan açmak için package ve activity bilgilerini ekle:

```json
{
  "appium:appPackage": "com.example.app",
  "appium:appActivity": ".MainActivity"
}
```

**Start Session** butonuna bas. Inspector Android ekran görüntüsünü ve page source’u göstermelidir.

---

## 4B) iOS + Appium Inspector

iOS’ta `remoteConnectUrl`, Mercury WebDriverAgent proxy adresidir. API yanıtında protokol yoksa `http://` ekle; zaten varsa tekrar ekleme:

```bash
case "$REMOTE_CONNECT_URL" in
  http://*|https://*) WDA_URL="$REMOTE_CONNECT_URL" ;;
  *) WDA_URL="http://$REMOTE_CONNECT_URL" ;;
esac

printf 'WDA URL=%s\n' "$WDA_URL"
curl -sS "${WDA_URL%/}/status" | jq .
```

Status isteği bir WDA yanıtı döndürmelidir. Timeout olursa önce ağ yönlendirmesi, firewall, WDA veya Mercury iOS provider sorununu düzelt.

Lokal Appium'da ayrı bir terminalde başlat. Merkezi Appium'da bu komutu atla ve
`curl http://APPIUM_HOST:4723/status` ile uzak sunucuyu doğrula:

```bash
appium --address 127.0.0.1 --port 4723
```

Appium Inspector’da **New Session** ekranını aç ve seçilen Appium server alanlarını doldur:

| Inspector alanı | Değer |
| --- | --- |
| Remote Host | `127.0.0.1` (lokal) veya `APPIUM_HOST` (merkezi) |
| Remote Port | `4723` |
| Remote Path | `/` |
| SSL | Kapalı |

Inspector’ın JSON capability editor’üne şunu yapıştır:

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:webDriverAgentUrl": "http://devicefarm.example:18200",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

`http://devicefarm.example:18200` yerine normalize edilmiş `WDA_URL` değerini yaz. Kurulu bir uygulamayı açmak için bundle identifier ekle:

```json
{
  "appium:bundleId": "com.example.app"
}
```

Mercury iOS provider WDA yaşam döngüsünü yönetir. `appium:webDriverAgentUrl`, XCUITest’in mevcut WDA adresini kullanmasını sağlar. **Start Session** butonuna bastığında Inspector iOS ekran görüntüsünü ve page source’u göstermelidir.

---

## 5) Test sonunda cihazları bırak

Önce Appium Inspector’da **Delete Session** butonuna bas. Android için daha sonra ADB köprüsünü kapatabilirsin:

```bash
adb disconnect "$REMOTE_CONNECT_URL"
```

Son olarak Mercury grubunu serbest bırak:

```bash
curl -sS -X DELETE \
  -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?group=$GROUP_ID"
```

Grup silme işlemini CI tarafında mutlaka `cleanup/finally` içine koy. Yalnızca Inspector'ı kapatmak veya Appium session'ını silmek Mercury rezervasyonunu bırakmaz.

---

## 6) Koşumu Builds sayfasından izle

2. adımda kullanılan `run=$RUN_ID` değeri **Builds** sayfasında (üst menü,
**Devices** ile **Settings** arasında) otomatik olarak bir kayıt oluşturur:

- Rezervasyon sürerken koşum `Çalışıyor` görünür; yeşil cihaz chip'ine tıklayarak **cihaz ekranını canlı izleyebilirsin**.
- Release çağrısından (veya timeout'tan) sonra koşum `Tamamlandı` olur; başlangıç/bitiş, süre ve kullanılan cihazlarla birlikte geçmişte kalır.
- `Tamamlandı`, rezervasyonun kapandığını (açık release veya timeout) gösterir; test assertion'larının geçtiği anlamına **gelmez**. Pass/fail sonucu test process exit code'u ve assertion'lardan gelir.
- Capture isteğine `&runUrl=https://ci.example/job/123` eklersen koşum adı CI job'ına tıklanabilir link olur.
- Eski koşumlar 30 gün sonra otomatik temizlenir (`BUILDS_RETENTION_DAYS`); biten koşumlar UI'dan da silinebilir.

Detaylar için: [Automation API](./automation-api.md)

---

## Sorun giderme

| Belirti | Kontrol |
| --- | --- |
| Inspector `127.0.0.1:4723` adresine bağlanamıyor | Lokal Appium process’inin çalıştığını ve Inspector SSL ayarının kapalı olduğunu kontrol et. |
| Inspector `404` veya unknown route döndürüyor | Remote Path `/` kullan; `/wd/hub` yalnızca uygun Appium `--base-path` ile kullanılmalıdır. |
| `Could not find a driver for automationName` | `appium driver list --installed` çalıştır; `uiautomator2` veya `xcuitest` kur. |
| Android listede yok veya `offline` | `adb connect` komutunu tekrarla, `adb devices -l` çıktısını kontrol et ve ilk sütundaki değeri `appium:udid` olarak kullan. |
| `adb connect`, `failed to authenticate` veya `unauthorized` diyor | Appium hostunun `~/.android/adbkey.pub` anahtarını **Settings → Keys → ADB Keys** altında kaydet, sonra tekrar bağlan. |
| Android test makinesinden çalışıyor ama merkezi Appium cihazı görmüyor | `adb connect` yanlış makinede çalışmıştır. Komutu merkezi Appium hostunda çalıştır (veya Ruby yardımcıda `MERCURY_ADB_SSH=user@APPIUM_HOST` kullan). |
| iOS WDA status adresine erişilemiyor | Host iOS provider, WDA logları, firewall ve Appium makinesinden erişimi kontrol et. |
| XCUITest yeniden WDA kurmaya çalışıyor | `appium:webDriverAgentUrl` ve `appium:useNewWDA: false` değerlerini kontrol et. |
| Session hemen düşüyor | `appium:newCommandTimeout` değerini artır, Mercury grup süresinin dolmadığını ve Appium/provider loglarını kontrol et. |
| Mercury `Device is not responding` döndürüyor | `mercury-provider`, `mercury-websocket` ve gerekiyorsa host iOS provider servislerini kontrol et. |
