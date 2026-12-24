# Appium and Appium Inspector (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Mercury's Appium server

Every Mercury Mac runs a managed **Appium 4** server with the **XCUITest** (iOS)
and **UiAutomator2** (Android) drivers. It is reached through Mercury's own
address, so users and CI machines do not install Appium.

Replace `<MERCURY_DOMAIN>` with your Mercury address, e.g. `192.168.1.100`:

| What | Address |
|---|---|
| Appium Inspector in the browser | `https://<MERCURY_DOMAIN>/inspector` (opened by **Start Inspector** on the device's **Inspector** tab) |
| Appium server for tests and the desktop Inspector | **`http://<MERCURY_DOMAIN>/appium`** |
| Health check | `http://<MERCURY_DOMAIN>/appium/status` returns `"ready": true` |

The **Appium endpoint** page in the sidebar shows the server address, its health,
the running sessions and ready capabilities.

- **Use `http://` on port 80.** Mercury's certificate is self-signed: browsers
  let you accept it, but Appium clients reject `https://` with
  `CERTIFICATE_VERIFY_FAILED` / `self signed certificate`.
- **Do not use port `4723`.** Appium listens only on the Mercury Mac; other
  machines reach it through `/appium`.
- The server has no separate login: anyone who can reach Mercury can use it.

**Install and repair.** `mercury ios-auto` and `mercury update` install it on
iOS hosts. On Android-only hosts, or to repair it, run (no `sudo`):

```bash
~/.mercury-farm/mercury appium
```

It installs into `~/.mercury-farm/appium` and runs as the `com.mercury.appium`
LaunchAgent (log: `~/.mercury-farm/appium/appium.log`). `--uninstall` removes
the LaunchAgent. If it asks for Node.js, which a Mac installed with
`--android-only` can lack, run
`bash ~/.mercury-farm/current/scripts/node-runtime.sh install` first.

**Requirements on the Mercury Mac:** a saved WDA signing team for iOS
([iOS devices](./ios-setup.md#step-3--save-the-webdriveragent-signing-team));
for Android, Java 17 and the Android SDK, which `mercury update` and
`mercury appium` install by themselves
([Android devices](./android-setup.md#android-with-appium)).

### 1. Appium Inspector in the browser

![Appium Inspector in Mercury](media/appium-inspector.gif)

1. Open **Devices** and click **Use** on the device.
2. Open the **Inspector** tab next to **Dashboard** and click **Start
   Inspector**. Allow pop-ups for Mercury if the browser blocks them.
3. Appium Inspector opens in a new browser tab with the session already running;
   **Open Inspector** opens it again. Tap and swipe there, select elements and
   copy their locators.
4. When done, go back to Mercury and click **Stop** on the **Inspector** tab or
   **Stop Inspector** on the device screen; leaving the device does the same.

While Inspector runs, Mercury covers the device screen with **Appium Inspector
is in control**; **Stop Inspector** there gives the screen back. The
**Inspector** tab shows the device endpoint and the capabilities; **Copy
capabilities** copies them for your own tests.

### 2. Desktop Appium Inspector

In **Appium Inspector → Appium Server**:

| Field | Value |
|---|---|
| Remote Host | `<MERCURY_DOMAIN>` |
| Remote Port | `80` |
| Remote Path | `/appium` |
| SSL | Off |

Get the capabilities with **Use** → **Inspector** tab → **Start Inspector** →
**Copy capabilities**, then close the browser tab with Appium Inspector (a device
runs one Appium session at a time) and paste them into the desktop Inspector. Or
reserve the device with the API as in section 3.

### 3. Tests from another machine (CI)

**Step 1 — Create a token.** In Mercury open **Settings → Keys → Access tokens**
and create a token. Then set these values on the test machine. `PLATFORM` is
`android` or `ios`; `RUN_ID` is the name of the run on the **Builds** page. The
address starts with `http://` because test clients reject the self-signed
certificate.

```bash
export MERCURY_BASE_URL="http://<MERCURY_DOMAIN>"
export MERCURY_TOKEN="<token>"
export PLATFORM="android"
export RUN_ID="checkout-$(date +%s)"
```

**Step 2 — Reserve a device.** `timeout` is the reservation in seconds.

```bash
CAPTURE="$(curl -sS -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?amount=1&timeout=1800&run=$RUN_ID&type=$PLATFORM&need_amount=true")"
GROUP_ID="$(echo "$CAPTURE" | jq -r '.group.id')"
SERIAL="$(echo "$CAPTURE" | jq -r '.group.devices[0].serial')"
```

**Step 3 — Get the device endpoint.**

```bash
ENDPOINT="$(curl -sS -X POST -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" -d "{\"serial\":\"$SERIAL\"}" \
  "$MERCURY_BASE_URL/api/v1/autotests/useDevice" | jq -r '.remoteConnectUrl')"
```

`ENDPOINT` is `HOST:PORT`. On Android it is the ADB endpoint (`appium:udid`); on
iOS it is the WebDriverAgent endpoint, used as `http://HOST:PORT`.

**Step 4 — Create the Appium session** at `http://<MERCURY_DOMAIN>/appium`.

iOS capabilities:

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:udid": "<SERIAL>",
  "appium:webDriverAgentUrl": "http://<ENDPOINT>",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Android capabilities (Mercury's Appium runs `adb connect` for you):

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "<ENDPOINT>",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Add `appium:bundleId` (iOS) or `appium:appPackage` and `appium:appActivity`
(Android) to start an installed app. The **Appium endpoint** page in Mercury has
longer client examples to copy. In the short ones below, `caps` (in Java
`options`) stands for these capabilities:

```python
# Python (Appium-Python-Client)
from appium import webdriver
from appium.options.common import AppiumOptions
options = AppiumOptions()
options.load_capabilities(caps)
driver = webdriver.Remote("http://192.168.1.100/appium", options=options)
```

```java
// Java (java-client)
AndroidDriver driver = new AndroidDriver(new URL("http://192.168.1.100/appium"), options);
```

```js
// WebdriverIO (wdio.conf.js)
export const config = { protocol: 'http', hostname: '192.168.1.100', port: 80, path: '/appium', capabilities: [caps] }
```

```ruby
# Ruby (appium_lib_core)
driver = Appium::Core.for(caps: caps, appium_lib: { server_url: 'http://192.168.1.100/appium' }).start_driver
```

**Step 5 — Release the device** in your `finally`/cleanup step, even when tests
fail:

```bash
curl -sS -X DELETE -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?group=$GROUP_ID"
```

The run appears on the **Builds** page as `Running`, where you can watch the
device live, and turns `Finished` after the release. Complete clients for Ruby,
Java and Playwright, parallel runs and CI pipelines are in the
[Automation API](./automation-api.md) and [Parallel runs](./parallel-execution.md).

### 4. Your own Appium server (optional)

You can also run Appium elsewhere, e.g. on a CI agent: `npm install -g appium`,
then `appium driver install uiautomator2` for Android and
`appium driver install xcuitest` for iOS. Then:

- **Android:** run `adb connect <ENDPOINT>` **on the Appium machine** and add
  that machine's `~/.android/adbkey.pub` under **Settings → Keys → ADB keys**.
- **iOS:** pass `appium:webDriverAgentUrl` and `appium:useNewWDA: false` as
  above; the Appium machine must reach the endpoint.

### Troubleshooting

This checks Node.js, adb, Java, Xcode, Appium with its drivers and the connected
devices, and says what is missing. On a Mac with only Android devices, `xcodebuild`
and `idevice_id` may be missing; with only iOS devices, `adb` and `java`:

```bash
bash ~/.mercury-farm/current/scripts/check-appium-setup.sh
```

| Symptom | Fix |
|---|---|
| `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate`, `PKIX path building failed` | Use `http://<MERCURY_DOMAIN>/appium` (port 80, SSL off). |
| Cannot connect to `<MERCURY_DOMAIN>:4723` | Port 4723 is only open on the Mercury Mac. Use `http://<MERCURY_DOMAIN>/appium`. |
| `404` / unknown route | The path must be `/appium`, not `/` or `/wd/hub`. |
| **Could not start Appium Inspector**, or no session in the Inspector tab | Run `~/.mercury-farm/mercury appium`; check `curl http://127.0.0.1:4723/appium/status` on the Mac and `~/.mercury-farm/appium/appium.log`. iOS needs a saved signing team. |
| Android: *The device rejected the ADB key of the Appium host*, or *… did not become ready: error: device offline* | Run `~/.mercury-farm/mercury update` (Mercury then trusts its own Mac's key by itself); `mercury status` must show `Mercury Mac ADB key: trusted for Appium`. |
| Android: *Neither ANDROID_HOME nor ANDROID_SDK_ROOT environment variable was exported* | Run `~/.mercury-farm/mercury appium`; it installs Java 17 and the SDK. |
| Android (Xiaomi, Redmi, POCO): *Cannot start the 'io.appium.settings' application* | On the device turn on **Developer options → Install via USB** and **USB debugging (Security settings)**. |
| Android: *Device was disconnected* when a session starts (Mercury before v0.20.3) | Update Mercury; then run `adb disconnect` for old `HOST:PORT` entries in `adb devices` on the Mac. |
| iOS: XCUITest tries to build another WDA | Pass `appium:webDriverAgentUrl` and `appium:useNewWDA: false`. |
| Session closes after a while | Raise `appium:newCommandTimeout`; check the reservation `timeout`. |

---

## Türkçe

### Mercury'nin Appium sunucusu

Her Mercury Mac'inde, **XCUITest** (iOS) ve **UiAutomator2** (Android) sürücüleri
kurulu olan ve Mercury'nin yönettiği bir **Appium 4** sunucusu çalışır. Sunucuya
Mercury'nin kendi adresinden ulaşılır; kullanıcıların ve CI makinelerinin Appium
kurması gerekmez.

`<MERCURY_DOMAIN>` yerine Mercury adresinizi yazın, örn. `192.168.1.100`:

| Ne | Adres |
|---|---|
| Tarayıcıda Appium Inspector | `https://<MERCURY_DOMAIN>/inspector` (cihazın **Inspector** sekmesindeki **Start Inspector** açar) |
| Testler ve masaüstü Inspector için Appium sunucusu | **`http://<MERCURY_DOMAIN>/appium`** |
| Sağlık kontrolü | `http://<MERCURY_DOMAIN>/appium/status` `"ready": true` döner |

Kenar menüdeki **Appium endpoint** sayfası sunucu adresini, sunucunun durumunu,
açık oturumları ve hazır capability'leri gösterir.

- **80 portunda `http://` kullanın.** Mercury'nin sertifikası self-signed'dır:
  tarayıcı kabul etmenize izin verir ama Appium istemcileri `https://`'yi
  `CERTIFICATE_VERIFY_FAILED` / `self signed certificate` hatasıyla reddeder.
- **`4723` portunu kullanmayın.** Appium yalnızca Mercury Mac'inde dinler; diğer
  makineler ona `/appium` üzerinden ulaşır.
- Sunucunun ayrı bir girişi yoktur: Mercury'ye erişebilen herkes kullanabilir.

**Kurulum ve onarım.** iOS host'larında `mercury ios-auto` ve `mercury update`
onu kurar. Yalnızca Android kullanan host'larda veya onarmak için çalıştırın
(`sudo` olmadan):

```bash
~/.mercury-farm/mercury appium
```

`~/.mercury-farm/appium` altına kurulur ve `com.mercury.appium` LaunchAgent'ı
olarak çalışır (log: `~/.mercury-farm/appium/appium.log`). `--uninstall`
LaunchAgent'ı kaldırır. Node.js isterse (`--android-only` ile kurulan bir Mac'te
olmayabilir) önce `bash ~/.mercury-farm/current/scripts/node-runtime.sh install`
çalıştırın.

**Mercury Mac'inde gerekenler:** iOS için kayıtlı WDA imzalama ekibi
([iOS cihazlar](./ios-setup.md#adım-3--webdriveragent-imzalama-ekibini-kaydet));
Android için Java 17 ve Android SDK; bunları `mercury update` ve
`mercury appium` kendisi kurar
([Android cihazlar](./android-setup.md#appium-ile-android)).

### 1. Tarayıcıda Appium Inspector

![Mercury'de Appium Inspector](media/appium-inspector.gif)

1. **Devices** sayfasında cihazda **Use**'a tıklayın.
2. **Dashboard**'un yanındaki **Inspector** sekmesini açıp **Start
   Inspector**'a tıklayın. Tarayıcı açılır pencereyi engellerse Mercury'ye izin
   verin.
3. Appium Inspector yeni bir tarayıcı sekmesinde, oturum açılmış olarak gelir;
   **Open Inspector** onu yeniden açar. Orada dokunup kaydırın, element seçin ve
   locator kopyalayın.
4. İşiniz bitince Mercury'ye dönüp **Inspector** sekmesindeki **Stop**'a ya da
   cihaz ekranındaki **Stop Inspector**'a tıklayın; cihazı bırakmak da aynısını
   yapar.

Inspector çalışırken Mercury cihaz ekranını **Appium Inspector is in control**
(*Cihaz şu an Appium Inspector'da*) kutusuyla kapatır; oradaki **Stop
Inspector** ekranı geri verir. **Inspector** sekmesi cihaz adresini ve
capability'leri gösterir; **Copy capabilities** bunları kendi testleriniz için
kopyalar.

### 2. Masaüstü Appium Inspector

**Appium Inspector → Appium Server** bölümünde:

| Alan | Değer |
|---|---|
| Remote Host | `<MERCURY_DOMAIN>` |
| Remote Port | `80` |
| Remote Path | `/appium` |
| SSL | Kapalı |

Capability'leri **Use** → **Inspector** sekmesi → **Start Inspector** →
**Copy capabilities** ile alın, ardından Appium Inspector'ın açıldığı tarayıcı
sekmesini kapatın (bir cihazda aynı anda tek Appium oturumu çalışır) ve masaüstü
Inspector'a yapıştırın. Ya da cihazı 3. bölümdeki gibi API ile ayırın.

### 3. Başka makineden testler (CI)

**Adım 1 — Token oluşturun.** Mercury'de **Settings → Keys → Access tokens**
bölümünden bir token oluşturun. Sonra test makinesinde şu değerleri ayarlayın.
`PLATFORM`, `android` veya `ios` olur; `RUN_ID`, koşumun **Builds** sayfasındaki
adıdır. Test istemcileri self-signed sertifikayı reddettiği için adres `http://`
ile başlar.

```bash
export MERCURY_BASE_URL="http://<MERCURY_DOMAIN>"
export MERCURY_TOKEN="<token>"
export PLATFORM="android"
export RUN_ID="checkout-$(date +%s)"
```

**Adım 2 — Cihaz ayırın.** `timeout` saniye cinsinden ayırma süresidir.

```bash
CAPTURE="$(curl -sS -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?amount=1&timeout=1800&run=$RUN_ID&type=$PLATFORM&need_amount=true")"
GROUP_ID="$(echo "$CAPTURE" | jq -r '.group.id')"
SERIAL="$(echo "$CAPTURE" | jq -r '.group.devices[0].serial')"
```

**Adım 3 — Cihaz adresini alın.**

```bash
ENDPOINT="$(curl -sS -X POST -H "Authorization: Bearer $MERCURY_TOKEN" \
  -H "Content-Type: application/json" -d "{\"serial\":\"$SERIAL\"}" \
  "$MERCURY_BASE_URL/api/v1/autotests/useDevice" | jq -r '.remoteConnectUrl')"
```

`ENDPOINT` `HOST:PORT` biçimindedir. Android'de ADB adresidir (`appium:udid`);
iOS'ta WebDriverAgent adresidir ve `http://HOST:PORT` olarak kullanılır.

**Adım 4 — Appium oturumunu** `http://<MERCURY_DOMAIN>/appium` adresinde açın.

iOS capability'leri:

```json
{
  "platformName": "iOS",
  "appium:automationName": "XCUITest",
  "appium:udid": "<SERIAL>",
  "appium:webDriverAgentUrl": "http://<ENDPOINT>",
  "appium:useNewWDA": false,
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Android capability'leri (Mercury'nin Appium'u `adb connect`'i sizin için yapar):

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:udid": "<ENDPOINT>",
  "appium:newCommandTimeout": 300,
  "appium:noReset": true
}
```

Kurulu bir uygulamayı açmak için `appium:bundleId` (iOS) ya da
`appium:appPackage` ve `appium:appActivity` (Android) ekleyin. İstemci
örnekleri İngilizce bölümdeki gibidir; sunucu adresi her istemcide
`http://<MERCURY_DOMAIN>/appium`'dur. Oradaki `caps` (Java'da `options`) bu
capability'lerdir; Mercury'nin **Appium endpoint** sayfasında daha uzun,
kopyalanabilir örnekler vardır.

**Adım 5 — Cihazı bırakın.** Bunu testler başarısız olsa da çalışan
`finally`/cleanup adımına koyun:

```bash
curl -sS -X DELETE -H "Authorization: Bearer $MERCURY_TOKEN" \
  "$MERCURY_BASE_URL/api/v1/autotests?group=$GROUP_ID"
```

Koşum **Builds** sayfasında `Running` (*Çalışıyor*) olarak görünür, cihazı canlı
izleyebilirsiniz; bırakınca `Finished` (*Tamamlandı*) olur. Ruby, Java ve
Playwright için hazır istemciler, paralel koşum ve CI örnekleri [Automation
API](./automation-api.md#türkçe) ve [Paralel
koşum](./parallel-execution.md#türkçe) sayfalarında.

### 4. Kendi Appium sunucunuz (isteğe bağlı)

Appium'u başka bir yerde, örneğin bir CI agent'ında da çalıştırabilirsiniz:
`npm install -g appium`, ardından Android için
`appium driver install uiautomator2`, iOS için `appium driver install xcuitest`.
Bu durumda:

- **Android:** `adb connect <ENDPOINT>`'i **Appium makinesinde** çalıştırın ve o
  makinenin `~/.android/adbkey.pub` dosyasını **Settings → Keys → ADB keys**'e
  ekleyin.
- **iOS:** yukarıdaki gibi `appium:webDriverAgentUrl` ve `appium:useNewWDA:
  false` verin; Appium makinesi adrese ulaşabilmelidir.

### Sorun giderme

Şu komut Node.js'i, adb'yi, Java'yı, Xcode'u, sürücüleriyle birlikte Appium'u ve
bağlı cihazları kontrol eder, eksikleri yazar. Yalnızca Android cihaz kullanan
bir Mac'te `xcodebuild` ve `idevice_id`, yalnızca iOS cihaz kullanan bir Mac'te
`adb` ve `java` eksik olabilir:

```bash
bash ~/.mercury-farm/current/scripts/check-appium-setup.sh
```

| Belirti | Çözüm |
|---|---|
| `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate`, `PKIX path building failed` | `http://<MERCURY_DOMAIN>/appium` kullanın (port 80, SSL kapalı). |
| `<MERCURY_DOMAIN>:4723`'e bağlanılamıyor | 4723 yalnızca Mercury Mac'inde açıktır. `http://<MERCURY_DOMAIN>/appium` kullanın. |
| `404` / bilinmeyen route | Path `/` veya `/wd/hub` değil, `/appium` olmalıdır. |
| **Could not start Appium Inspector** (*Appium Inspector başlatılamadı*) ya da Inspector sekmesinde oturum yok | `~/.mercury-farm/mercury appium` çalıştırın; Mac'te `curl http://127.0.0.1:4723/appium/status` ve `~/.mercury-farm/appium/appium.log`'a bakın. iOS'ta imzalama ekibi kayıtlı olmalıdır. |
| Android: *The device rejected the ADB key of the Appium host* veya *… did not become ready: error: device offline* | `~/.mercury-farm/mercury update` çalıştırın (Mercury ardından kendi Mac'inin anahtarına kendisi güvenir); `mercury status` `Mercury Mac ADB key: trusted for Appium` göstermelidir. |
| Android: *Neither ANDROID_HOME nor ANDROID_SDK_ROOT environment variable was exported* | `~/.mercury-farm/mercury appium` çalıştırın; Java 17 ve SDK'yı kurar. |
| Android (Xiaomi, Redmi, POCO): *Cannot start the 'io.appium.settings' application* | Cihazda **Geliştirici seçenekleri → USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik ayarları)** seçeneklerini açın. |
| Android: oturum başlarken **Device was disconnected** (*Cihazın bağlantısı kesildi*), v0.20.3 öncesi Mercury | Mercury'yi güncelleyin; sonra Mac'te `adb devices`'taki eski `HOST:PORT` kayıtları için `adb disconnect` çalıştırın. |
| iOS: XCUITest başka bir WDA derlemeye çalışıyor | `appium:webDriverAgentUrl` ve `appium:useNewWDA: false` verin. |
| Oturum bir süre sonra kapanıyor | `appium:newCommandTimeout`'u artırın; ayırmadaki `timeout`'u kontrol edin. |
