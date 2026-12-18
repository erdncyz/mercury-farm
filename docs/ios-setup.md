# iOS Devices (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Which path does a device use?

Mercury picks the path from the device's iOS version; you do not configure it.

| Device | Screen in the browser | Touch and keys | Needs on the Mac |
|---|---|---|---|
| iPhone/iPad with **iOS 27 or later** | Native CoreDevice stream, full resolution up to 30 fps | Fast Input (CoreDevice HID) | RemoteXPC tunnel, touch input helper |
| iPhone/iPad **below iOS 27** | WebDriverAgent (WDA) screenshots, about 10–15 fps | WebDriverAgent | WDA signing team |
| iOS simulators | Meta idb | Meta idb | `idb_companion`, `IOS_ALLOW_SIMULATORS=1` |

Appium, the Appium Inspector tab and MCP always use WebDriverAgent, so **every
host with physical iPhones needs a WDA signing team**, whatever the iOS version.

### Step 1 — Prepare the Mac

Complete the iOS part of [Installation, step 1](./getting-started.md#step-1--install-the-prerequisites):
the full Xcode, its license, an Apple ID in **Xcode → Settings → Accounts**, and
`brew install node libimobiledevice usbmuxd`.

Each iOS version on your devices must be known to Xcode. If a log says
`iOS X.Y is not installed`, install that platform in
**Xcode → Settings → Components**. After an Xcode update, open Xcode once.

### Step 2 — Prepare every iPhone/iPad

1. Connect it with a **data** cable, directly or through a powered hub
   ([Hardware](./hardware.md)).
2. Unlock it and tap **Trust** on *Trust This Computer?*, then enter the device
   passcode.
3. Open **Xcode → Window → Devices and Simulators** once so Xcode pairs with the
   device and prepares it. Wait until the device no longer shows *Preparing*.
4. Turn on **Developer Mode**: **Settings → Privacy & Security → Developer Mode**.
   The device restarts; confirm the prompt after the restart.
5. Set **Settings → Display & Brightness → Auto-Lock → Never**. A locked device
   cannot be controlled (*Development services need to be enabled. Ensure that
   the device is unlocked*).
6. Check that the Mac sees it:

   ```bash
   xcrun devicectl list devices     # State: connected
   idevice_id -l                    # lists the UDID
   ```

### Step 3 — Save the WebDriverAgent signing team

WebDriverAgent is the XCTest app Mercury builds and installs on the device. List
the Apple teams of this Mac's signing certificates:

```bash
~/.mercury-farm/mercury wda-signing
```

```text
Teams of this Mac's Apple Development certificates:
  ABCDE12345  Your Company
```

Save one of the 10-character team IDs:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345
```

If that team already signed WebDriverAgent under a bundle ID, pass it too, so
the existing provisioning profile is reused:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345 com.facebook.WebDriverAgentRunner
```

The setting is stored in `~/.mercury-farm/.ios-provider.env` and kept by every
update. Do not set the team inside the Xcode project; that copy is replaced on
updates.

With a **free Apple ID**, iOS asks you to trust the developer app after the
first build: **Settings → General → VPN & Device Management** → your Apple ID →
**Trust**. Free provisioning profiles expire after 7 days; Mercury rebuilds WDA
automatically when a cached build no longer starts.

### Step 4 — Install the iOS services

```bash
~/.mercury-farm/mercury ios-auto
```

`ios-auto` installs or refreshes, in one step:

| Component | Purpose |
|---|---|
| iOS provider LaunchAgent | Finds devices and runs one worker per device; starts again after a reboot |
| RemoteXPC tunnel (root LaunchDaemon) | Native iOS 27+ screen. **Enter your macOS password when `sudo` asks** |
| Touch input helper (`~/.mercury-farm/native/fastinput-helper`) | Touch and keys on iOS 27+; built once from source with Xcode |
| Managed Appium server | Appium Inspector tab and Appium tests ([Appium](./appium-integration.md)) |

It prints a warning when no signing team is saved.

### Step 5 — Verify

```bash
~/.mercury-farm/mercury status
~/.mercury-farm/mercury ios-tunnel status
```

`status` must show the provider `running`, your signing team, the touch helper
`installed` and Appium `running`. `ios-tunnel status` must say `running` and list
one tunnel per iOS 27+ device.

Devices appear in **Devices** within a few seconds. The first start of a device
below iOS 27 builds WDA, which takes 1–3 minutes; the device shows **Preparing**
meanwhile.

### iOS 27 and later

- **Tunnel:** the screen comes from CoreDevice over a RemoteXPC tunnel that runs
  as root. `ios-auto` and `update` install it. Manage it by hand with
  `~/.mercury-farm/mercury ios-tunnel install|status|uninstall`. Log:
  `/Library/Logs/mercury-ios-tunnel.log`. Without the tunnel the screen does not
  start; there is no WDA fallback for these devices.
- **Touch input helper:** built from pinned sources the first time `ios-auto`
  runs (needs access to github.com). It uses private Apple frameworks, so
  rebuild it after a major Xcode or macOS update:

  ```bash
  bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput
  ```

- **WDA** runs only while Appium, the Inspector tab or MCP use the device. Manual
  input pauses while automation owns the device.
- If a tunnel goes stale, the worker asks the tunnel daemon to recreate it and
  retries once. Reopen the device if the screen stays black.

### Below iOS 27

- WDA starts together with the device worker and supplies both the screen and
  touch. Appium, the Inspector tab and MCP share that WDA.
- The signing team is required; without it the device keeps returning to
  **Preparing**.
- Keep the device unlocked (Auto-Lock **Never**).
- Optional, experimental: `IOS_SCREEN_CAPTURE_MODE=auto` in
  `~/.mercury-farm/config/variables.env` uses USB screen mirroring at about
  30 fps; see [Screen streaming](./streaming.md).

### Simulators and the iPhone Duo

1. Build Meta idb's companion once (needs `brew install xcodegen protobuf`):

   ```bash
   bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb
   ```

2. Set `IOS_ALLOW_SIMULATORS=1` in `~/.mercury-farm/config/variables.env` and run
   `~/.mercury-farm/mercury ios-auto`.
3. Boot simulators yourself (Xcode, or `xcrun simctl boot <UDID>`). Every booted
   simulator appears as "<name> (Simulator)"; a shut-down simulator disappears.

The iPhone Duo simulator gets Fold buttons. While it is open, Mercury shows and
controls its inner screen with [AXe](https://github.com/cameroncooke/AXe), which
is GPL-3.0 licensed and therefore not shipped with Mercury. Install it once on
every Mac that runs a Duo simulator:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

### Installing apps

- **Devices:** an `.ipa` signed for that device: a Development or Ad Hoc build
  whose provisioning profile includes the device UDID, or an Enterprise build.
  App Store and TestFlight builds do not install.
- **Simulators:** a `.zip` with the simulator build (`.app`). In Xcode pick *Any
  iOS Simulator Device*, run **Product → Build**, and zip the `.app` from
  `Build/Products/Debug-iphonesimulator` in DerivedData.
- Simulators also accept a Development, Ad Hoc or Enterprise device `.ipa`.
  Mercury marks its arm64 code as simulator code with `vtool`, signs it ad hoc
  and installs it; entitlements such as push notifications or shared keychain
  groups are dropped.

### Settings

Add these to `~/.mercury-farm/config/variables.env`, then run
`~/.mercury-farm/mercury ios-auto`.

| Variable | Default | Effect |
|---|---|---|
| `IOS_ALLOW_SIMULATORS` | `1` when idb is installed | `0` lists physical devices only |
| `IOS_SERIALS` | all | Comma-separated UDIDs this provider may use |
| `IOS_PROVIDER_SHARD` | `0` | Run several providers on one Mac ([Parallel runs](./parallel-execution.md)) |
| `IOS_PORT_STRIDE` | `1000` | Port offset between shards |
| `IOS_WDA_DERIVED_DATA_PATH` | `~/Library/Caches/mercury-farm/wda/<hash>` | WebDriverAgent build cache |
| `IOS_WDA_FORCE_BUILD` | `0` | `1` rebuilds WDA on every start |

Screen quality settings are in [Screen streaming](./streaming.md).

### Logs and stopping the provider

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.err.log
```

To stop the iOS provider permanently (it otherwise starts with the Mac):

```bash
launchctl bootout gui/$(id -u)/com.mercury.ios-provider || true
launchctl disable gui/$(id -u)/com.mercury.ios-provider || true
rm -f "$HOME/Library/LaunchAgents/com.mercury.ios-provider.plist"
```

`~/.mercury-farm/mercury ios-auto` installs and enables it again. Error
messages and fixes are in [Troubleshooting](./troubleshooting.md#ios).

---

## Türkçe

### Cihaz hangi yolu kullanır?

Mercury yolu cihazın iOS sürümüne göre seçer; ayar yapmanız gerekmez.

| Cihaz | Tarayıcıdaki ekran | Dokunma ve tuşlar | Mac'te gerekenler |
|---|---|---|---|
| **iOS 27 ve üstü** iPhone/iPad | Yerel CoreDevice akışı, tam çözünürlük, 30 fps'e kadar | Fast Input (CoreDevice HID) | RemoteXPC tüneli, dokunma yardımcısı |
| **iOS 27 altı** iPhone/iPad | WebDriverAgent (WDA) ekran görüntüleri, yaklaşık 10–15 fps | WebDriverAgent | WDA imzalama ekibi |
| iOS simülatörleri | Meta idb | Meta idb | `idb_companion`, `IOS_ALLOW_SIMULATORS=1` |

Appium, Appium Inspector sekmesi ve MCP her zaman WebDriverAgent kullanır; bu
yüzden **fiziksel iPhone bağlı her host'ta, iOS sürümü ne olursa olsun, WDA
imzalama ekibi gerekir**.

### Adım 1 — Mac'i hazırla

[Kurulum, adım 1](./getting-started.md#adım-1--gereksinimleri-kur)'in iOS
bölümünü tamamlayın: tam Xcode, lisansı, **Xcode → Settings → Accounts**'ta bir
Apple ID ve `brew install node libimobiledevice usbmuxd`.

Cihazlarınızdaki her iOS sürümünü Xcode tanımalıdır. Logda `iOS X.Y is not
installed` yazarsa o platformu **Xcode → Settings → Components**'tan kurun.
Xcode güncellemesinden sonra Xcode'u bir kez açın.

### Adım 2 — Her iPhone/iPad'i hazırla

1. **Veri** kablosuyla doğrudan ya da güçlü bir hub ile bağlayın
   ([Donanım](./hardware.md#türkçe)).
2. Kilidini açın, *Bu Bilgisayara Güvenilsin mi?* sorusunda **Güven**'e dokunun
   ve cihaz şifresini girin.
3. Xcode'un cihazla eşleşip hazırlaması için **Xcode → Window → Devices and
   Simulators** penceresini bir kez açın. Cihazda *Preparing* yazısı kaybolana
   kadar bekleyin.
4. **Geliştirici Modu**'nu açın: **Ayarlar → Gizlilik ve Güvenlik → Geliştirici
   Modu**. Cihaz yeniden başlar; açıldıktan sonra soruyu onaylayın.
5. **Ayarlar → Ekran ve Parlaklık → Otomatik Kilit → Asla** yapın. Kilitli cihaz
   kontrol edilemez (*Development services need to be enabled. Ensure that the
   device is unlocked*).
6. Mac'in cihazı gördüğünü kontrol edin:

   ```bash
   xcrun devicectl list devices     # State: connected
   idevice_id -l                    # UDID'yi listeler
   ```

### Adım 3 — WebDriverAgent imzalama ekibini kaydet

WebDriverAgent, Mercury'nin derleyip cihaza kurduğu XCTest uygulamasıdır. Bu
Mac'teki imza sertifikalarının Apple ekiplerini listeleyin:

```bash
~/.mercury-farm/mercury wda-signing
```

```text
Teams of this Mac's Apple Development certificates:
  ABCDE12345  Your Company
```

10 karakterlik Team ID'lerden birini kaydedin:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345
```

Bu ekip WebDriverAgent'ı daha önce bir bundle ID ile imzaladıysa, mevcut
provisioning profile'ın kullanılması için onu da verin:

```bash
~/.mercury-farm/mercury wda-signing ABCDE12345 com.facebook.WebDriverAgentRunner
```

Ayar `~/.mercury-farm/.ios-provider.env` dosyasına yazılır ve her güncellemede
korunur. Team'i Xcode projesinin içinde ayarlamayın; o kopya güncellemelerde
değişir.

**Ücretsiz Apple ID** ile iOS ilk derlemeden sonra geliştirici uygulamasına
güvenmenizi ister: **Ayarlar → Genel → VPN ve Aygıt Yönetimi** → Apple ID'niz →
**Güven**. Ücretsiz provisioning profile'ların süresi 7 günde dolar; önbellekteki
derleme artık başlamazsa Mercury WDA'yı otomatik olarak yeniden derler.

### Adım 4 — iOS servislerini kur

```bash
~/.mercury-farm/mercury ios-auto
```

`ios-auto` tek adımda şunları kurar veya yeniler:

| Bileşen | Görevi |
|---|---|
| iOS provider LaunchAgent | Cihazları bulur, her cihaz için bir worker çalıştırır; Mac yeniden başlayınca kendisi açılır |
| RemoteXPC tüneli (root LaunchDaemon) | iOS 27+ yerel ekranı. **`sudo` sorduğunda macOS şifrenizi girin** |
| Dokunma yardımcısı (`~/.mercury-farm/native/fastinput-helper`) | iOS 27+'da dokunma ve tuşlar; Xcode ile kaynaktan bir kez derlenir |
| Yönetilen Appium sunucusu | Appium Inspector sekmesi ve Appium testleri ([Appium](./appium-integration.md#türkçe)) |

İmzalama ekibi kayıtlı değilse uyarı yazar.

### Adım 5 — Doğrula

```bash
~/.mercury-farm/mercury status
~/.mercury-farm/mercury ios-tunnel status
```

`status` provider'ı `running`, imzalama ekibinizi, dokunma yardımcısını
`installed` ve Appium'u `running` göstermelidir. `ios-tunnel status` `running`
demeli ve her iOS 27+ cihaz için bir tünel listelemelidir.

Cihazlar birkaç saniye içinde **Devices** sayfasında görünür. iOS 27 altı bir
cihazın ilk açılışında WDA derlenir; bu 1–3 dakika sürer ve cihaz bu sırada
**Preparing** görünür.

### iOS 27 ve üstü

- **Tünel:** ekran, root olarak çalışan bir RemoteXPC tüneli üzerinden
  CoreDevice'tan gelir. `ios-auto` ve `update` onu kurar. Elle yönetmek için
  `~/.mercury-farm/mercury ios-tunnel install|status|uninstall`. Log:
  `/Library/Logs/mercury-ios-tunnel.log`. Tünel yoksa ekran açılmaz; bu
  cihazlarda WDA yedeği yoktur.
- **Dokunma yardımcısı:** `ios-auto` ilk çalıştığında sabitlenmiş kaynaktan
  derlenir (github.com erişimi gerekir). Apple'ın özel framework'lerini
  kullandığı için büyük Xcode veya macOS güncellemelerinden sonra yeniden
  derleyin:

  ```bash
  bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput
  ```

- **WDA** yalnızca Appium, Inspector sekmesi veya MCP cihazı kullanırken
  çalışır. Otomasyon cihazı kullanırken manuel giriş durur.
- Tünel bozulursa worker tünel daemon'undan tüneli yeniden kurmasını ister ve bir
  kez daha dener. Ekran siyah kalırsa cihazı yeniden açın.

### iOS 27 altı

- WDA cihaz worker'ıyla birlikte başlar; hem ekranı hem dokunmayı sağlar.
  Appium, Inspector sekmesi ve MCP aynı WDA'yı paylaşır.
- İmzalama ekibi zorunludur; yoksa cihaz sürekli **Preparing**'e döner.
- Cihazın kilidini açık tutun (Otomatik Kilit **Asla**).
- İsteğe bağlı, deneysel: `~/.mercury-farm/config/variables.env` içinde
  `IOS_SCREEN_CAPTURE_MODE=auto`, USB ekran yansıtmayla yaklaşık 30 fps verir;
  bkz. [Görüntü akışı](./streaming.md#türkçe).

### Simülatörler ve iPhone Duo

1. Meta idb companion'ı bir kez derleyin (`brew install xcodegen protobuf`
   gerekir):

   ```bash
   bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb
   ```

2. `~/.mercury-farm/config/variables.env` dosyasına `IOS_ALLOW_SIMULATORS=1`
   ekleyip `~/.mercury-farm/mercury ios-auto` çalıştırın.
3. Simülatörleri kendiniz açın (Xcode veya `xcrun simctl boot <UDID>`). Açık her
   simülatör "<ad> (Simulator)" olarak görünür; kapanan simülatör listeden kalkar.

iPhone Duo simülatörüne Katlama butonları gelir. Duo açıkken Mercury iç ekranı
[AXe](https://github.com/cameroncooke/AXe) ile gösterir ve kontrol eder. AXe
GPL-3.0 lisanslı olduğu için Mercury ile dağıtılmaz; Duo simülatörü çalıştıran
her Mac'e bir kez kurun:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

### Uygulama yükleme

- **Cihazlar:** o cihaz için imzalanmış `.ipa`: provisioning profile'ında cihazın
  UDID'si olan Development ya da Ad Hoc build veya Enterprise build. App Store ve
  TestFlight build'leri yüklenmez.
- **Simülatörler:** simülatör build'ini (`.app`) içeren bir `.zip`. Xcode'da *Any
  iOS Simulator Device* seçip **Product → Build** yapın ve DerivedData içindeki
  `Build/Products/Debug-iphonesimulator` altındaki `.app`'i zipleyin.
- Simülatörler cihaz için alınmış Development, Ad Hoc veya Enterprise `.ipa`'yı da
  kabul eder. Mercury arm64 kodunu `vtool` ile simülatör kodu olarak işaretler,
  ad hoc imzalar ve kurar; push bildirimi veya paylaşılan keychain grubu gibi
  entitlement'lar düşer.

### Ayarlar

Bunları `~/.mercury-farm/config/variables.env` dosyasına ekleyip
`~/.mercury-farm/mercury ios-auto` çalıştırın.

| Değişken | Varsayılan | Etkisi |
|---|---|---|
| `IOS_ALLOW_SIMULATORS` | idb kuruluysa `1` | `0` yalnızca fiziksel cihazları listeler |
| `IOS_SERIALS` | hepsi | Bu provider'ın kullanacağı UDID'ler (virgülle) |
| `IOS_PROVIDER_SHARD` | `0` | Aynı Mac'te birden fazla provider ([Paralel koşum](./parallel-execution.md)) |
| `IOS_PORT_STRIDE` | `1000` | Shard'lar arası port farkı |
| `IOS_WDA_DERIVED_DATA_PATH` | `~/Library/Caches/mercury-farm/wda/<hash>` | WebDriverAgent derleme önbelleği |
| `IOS_WDA_FORCE_BUILD` | `0` | `1` her başlangıçta WDA'yı yeniden derler |

Görüntü kalitesi ayarları [Görüntü akışı](./streaming.md#türkçe) sayfasında.

### Loglar ve provider'ı durdurma

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.err.log
```

iOS provider'ı kalıcı olarak durdurmak için (aksi halde Mac ile birlikte başlar):

```bash
launchctl bootout gui/$(id -u)/com.mercury.ios-provider || true
launchctl disable gui/$(id -u)/com.mercury.ios-provider || true
rm -f "$HOME/Library/LaunchAgents/com.mercury.ios-provider.plist"
```

`~/.mercury-farm/mercury ios-auto` onu yeniden kurar ve açar. Hata mesajları ve
çözümleri [Sorun giderme](./troubleshooting.md#ios-1) sayfasında.
