# iOS Devices (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Which path does a device use?

Mercury picks the path from the device's iOS or tvOS version; you do not configure it.

| Device | Screen in the browser | Touch and keys | Needs on the Mac |
|---|---|---|---|
| iPhone/iPad with **iOS 27 or later** | Native CoreDevice stream, full resolution up to 60 fps | Fast Input (CoreDevice HID) | RemoteXPC tunnel, touch input helper |
| iPhone/iPad **below iOS 27** | WebDriverAgent (WDA) screenshots, about 15–20 fps | WebDriverAgent | WDA signing team |
| Apple TV with **tvOS 27 or later** ([experimental](./apple-tv.md)) | Native CoreDevice stream over the network | The remote's buttons and a keyboard (CoreDevice HID) | RemoteXPC tunnel paired with the TV, `IOS_APPLE_TVS` |
| Apple TV **below tvOS 27** ([experimental](./apple-tv.md)) | WebDriverAgent screenshots over the network | The remote's buttons, through WebDriverAgent | WDA signing team, `IOS_APPLE_TVS` |
| iOS simulators | Meta idb | Meta idb | `idb_companion`, `IOS_ALLOW_SIMULATORS=1` |

Appium, the Inspector tab and MCP always use WebDriverAgent, so **every host with
physical iPhones needs a WDA signing team**, whatever the iOS version.

### Step 1 — Prepare the Mac

Complete the iOS part of [Installation, step 1](./getting-started.md#step-1--install-the-prerequisites):
the full Xcode, its license, your Apple ID and a signing certificate in Xcode, and
`brew install libimobiledevice`.

Each iOS version on your devices must be known to Xcode. If a log says
`iOS X.Y is not installed`, install that platform in
**Xcode → Settings → Components**. After an Xcode update, open Xcode once.

### Step 2 — Prepare every iPhone/iPad

1. Connect it with a **data** cable, directly or through a powered hub
   ([Hardware](./hardware.md)).
2. Unlock it and tap **Trust** on *Trust This Computer?*, then enter the device
   passcode.
3. Open **Xcode → Open Developer Tool → Device Hub** once (older Xcode:
   **Window → Devices and Simulators**) so Xcode pairs with the device and
   prepares it. Wait until the device no longer shows *Preparing*.
4. Turn on **Developer Mode**: **Settings → Privacy & Security → Developer Mode**.
   The device restarts; confirm the prompt after the restart.
5. Set **Settings → Display & Brightness → Auto-Lock → Never**. A locked device
   cannot be controlled (*Development services need to be enabled. Ensure that
   the device is unlocked*). Mercury wakes a sleeping device when somebody takes
   it, but it cannot enter a passcode.
6. Check that the Mac sees it. The first list must show the device as `connected`
   or `available`, not as `unavailable`; it knows only iOS 17 and later. The second
   one must show its UDID:

   ```bash
   xcrun devicectl list devices
   idevice_id -l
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

If it finds no certificate, create one in Xcode: open **Xcode → Settings → Apple
Accounts** (older versions: **Accounts**), select your Apple ID and your team, then
**Manage Certificates → + → Apple Development**. Run the command again afterwards; it
then shows your team and its ID.

Save your team; write its 10-character ID in place of `TEAM_ID`:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID
```

If that team already signed WebDriverAgent under a bundle ID, pass it too, so
the existing provisioning profile is reused:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID com.facebook.WebDriverAgentRunner
```

The setting is stored in `~/.mercury-farm/.ios-provider.env` and kept by every
update. Do not set the team inside the Xcode project; that copy is replaced on
updates.

Every device must be **registered** with that team once. The card of one that is
not says *Register the device with your Apple developer team*. Do one of these:

- In Xcode, open any project that signs automatically, choose the device as its
  run destination and click **Register Device** under **Signing & Capabilities**.
- Add its UDID in the Apple developer portal under **Devices**.
- Let Mercury register new devices: set `IOS_WDA_REGISTER_DEVICES=1`
  ([Settings](#settings)). Apple limits the number of devices per team and year.

Mercury tries again every minute, or at once when you plug the device in again.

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
| RemoteXPC tunnel (root LaunchDaemon) | Native screen of iOS 27+ and tvOS 27+. **Enter your macOS password when `sudo` asks** |
| Touch input helper (`~/.mercury-farm/native/fastinput-helper`) | Touch and keys on iOS 27+; built from source with Xcode |
| Managed Appium server | Inspector tab and Appium tests ([Appium](./appium-integration.md)) |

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

If an iPhone or iPad that you plug in later does not appear, run
`~/.mercury-farm/mercury ios-auto` again: the provider can overlook a device that
was plugged in after its start.

### iOS 27 and later

- **Tunnel:** the screen comes from CoreDevice over a RemoteXPC tunnel that runs
  as root. `ios-auto` and `update` install it. Manage it by hand with
  `~/.mercury-farm/mercury ios-tunnel install|status|uninstall`. Log:
  `/Library/Logs/mercury-ios-tunnel.log`. Without the tunnel the screen does not
  start; there is no WDA fallback for these devices.
- **Touch input helper:** built from pinned sources the first time `ios-auto`
  runs, and again when a Mercury update changes it (needs access to github.com).
  It uses private Apple frameworks, so rebuild it after a major Xcode or macOS
  update:

  ```bash
  bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput
  ```

- **Typing** uses the layout of the first keyboard under **Settings → General →
  Keyboard → Keyboards** on the phone. Emoji, several lines and text of more than
  200 characters are pasted instead; iOS may ask you to allow it.
- **System alerts**, such as permission questions, do not show in the live screen and
  block every touch until somebody answers them. **Alerts** below the screen shows the
  open one with its buttons.
- **WDA** runs only while Appium, the Inspector tab or MCP use the device, and for a
  short time for **Alerts**. Manual input pauses while automation owns the device.
- If a tunnel goes stale, the worker asks the tunnel daemon to recreate it and
  retries once. Reopen the device if the screen stays black.

### Below iOS 27

- WDA starts together with the device worker and supplies both the screen and
  touch. Appium, the Inspector tab and MCP share that WDA.
- The signing team is required; without it the device does not get ready, and its
  card says **Xcode cannot sign WebDriverAgent: save your signing team on the
  Mac**.
- Keep the device unlocked (Auto-Lock **Never**).
- **The clipboard:** iOS lets only the open app use it. When you copy from or to
  the phone, WebDriverAgent comes to the front for a moment, and the app you test
  returns by itself.
- Optional, experimental: `IOS_SCREEN_CAPTURE_MODE=auto` in
  `~/.mercury-farm/config/variables.env` uses USB screen mirroring at about
  30 fps; see [Screen streaming](./streaming.md).

### Simulators and the iPhone Duo

1. Set `IOS_ALLOW_SIMULATORS=1` in `~/.mercury-farm/config/variables.env` and run
   `~/.mercury-farm/mercury ios-auto`. When Meta idb's companion, which shows a
   simulator's screen and takes its input, is missing, this also builds it (from
   github.com) and installs XcodeGen and protobuf with Homebrew if needed. If the
   build fails, run it by hand:

   ```bash
   brew install xcodegen protobuf
   bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb
   ```

2. Boot simulators yourself (Xcode, or `xcrun simctl boot <UDID>`). Every booted
   simulator appears as `<name> (Simulator)`; a shut-down simulator disappears.
   It stays *Preparing* until its iOS has started, which takes longest the first
   time. Apple TV simulators work too, with the remote keys of a real
   [Apple TV](./apple-tv.md). They need neither signing nor idb.

What differs from a phone:

- Apps can be a `.zip` with the simulator's `.app` or an `.ipa` built for a
  device. Mercury converts the `.ipa` on a Mac with Apple silicon.
- Turkish letters and emoji are pasted, and iOS may ask you to allow it. It also
  asks before a link opens an app.

The iPhone Duo simulator gets **Fold** buttons on the **Dashboard** tab. The page
shows and controls whichever screen is on: the outer one while the phone is
closed, otherwise the inner one. After a start Mercury may open and close it once
by itself, because iOS sometimes leaves both screens on. Nothing more has to be
installed. Only if the hinge does not move, install
[AXe](https://github.com/cameroncooke/AXe), which Mercury then uses for it. AXe is
GPL-3.0 licensed and therefore not shipped with Mercury:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

### Apple TV (experimental)

Mercury controls Apple TVs over the network, without a cable. Pairing, settings and
use are in the [Apple TV](./apple-tv.md) guide.

### Installing apps

- **Devices:** an `.ipa` signed for that device: a Development or Ad Hoc build
  whose provisioning profile includes the device UDID, or an Enterprise build.
  App Store and TestFlight builds do not install.
- **Simulators:** a `.zip` with the simulator build (`.app`). In Xcode pick *Any
  iOS Simulator Device* (*Any tvOS Simulator Device* for an Apple TV), run
  **Product → Build**, and zip the `.app` from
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
| `IOS_ALLOW_SIMULATORS` | `1` when idb is installed and `IOS_SERIALS` is empty, otherwise `0` | `1` also lists booted simulators; `0` lists physical devices only |
| `IOS_SERIALS` | all | Comma-separated UDIDs of the physical devices this provider may use. Ignored while `IOS_ALLOW_SIMULATORS=1` is set |
| `IOS_APPLE_TVS` | none | Apple TVs to use: names or UDIDs separated by commas, or `all`. With several providers on one Mac, shard 0 takes them |
| `IOS_APPLE_TV_KEYBOARD` | keyboard language of the TV | Key layout for typing on tvOS 27 and later: `us` or `tr` (Turkish Q) |
| `IOS_PROVIDER_SHARD` | `0` | Number of this provider; changes its name and ports ([Parallel runs](./parallel-execution.md)) |
| `IOS_PORT_STRIDE` | `1000` | Port offset between shards |
| `IOS_WDA_DERIVED_DATA_PATH` | `~/Library/Caches/mercury-farm/wda/<hash>` | WebDriverAgent build cache |
| `IOS_WDA_FORCE_BUILD` | `0` | `1` rebuilds WDA on every start |
| `IOS_WDA_REGISTER_DEVICES` | `0` | `1` registers new devices with the signing team. Each one takes one of the team's places for the year |

Screen quality settings are in [Screen streaming](./streaming.md).

### Logs and stopping the provider

This follows the log and the error log together; **Ctrl+C** ends it:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log ~/.mercury-farm-runtime/ios-provider.launchd.err.log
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

Mercury yolu cihazın iOS veya tvOS sürümüne göre seçer; ayar yapmanız gerekmez.

| Cihaz | Tarayıcıdaki ekran | Dokunma ve tuşlar | Mac'te gerekenler |
|---|---|---|---|
| **iOS 27 ve üstü** iPhone/iPad | Yerel CoreDevice akışı, tam çözünürlük, 60 fps'e kadar | Fast Input (CoreDevice HID) | RemoteXPC tüneli, dokunma yardımcısı |
| **iOS 27 altı** iPhone/iPad | WebDriverAgent (WDA) ekran görüntüleri, yaklaşık 15–20 fps | WebDriverAgent | WDA imzalama ekibi |
| **tvOS 27 ve üstü** Apple TV ([deneysel](./apple-tv.md#türkçe)) | Ağ üzerinden yerel CoreDevice akışı | Kumanda tuşları ve klavye (CoreDevice HID) | TV ile eşleştirilmiş RemoteXPC tüneli, `IOS_APPLE_TVS` |
| **tvOS 27 altı** Apple TV ([deneysel](./apple-tv.md#türkçe)) | Ağ üzerinden WebDriverAgent ekran görüntüleri | WebDriverAgent aracılığıyla kumanda tuşları | WDA imzalama ekibi, `IOS_APPLE_TVS` |
| iOS simülatörleri | Meta idb | Meta idb | `idb_companion`, `IOS_ALLOW_SIMULATORS=1` |

Appium, Inspector sekmesi ve MCP her zaman WebDriverAgent kullanır; bu yüzden
**fiziksel iPhone bağlı her host'ta, iOS sürümü ne olursa olsun, WDA imzalama
ekibi gerekir**.

### Adım 1 — Mac'i hazırla

[Kurulum, adım 1](./getting-started.md#adım-1--gereksinimleri-kur)'in iOS
bölümünü tamamlayın: tam Xcode, lisansı, Xcode'da Apple ID'niz ile bir imzalama
sertifikası ve `brew install libimobiledevice`.

Cihazlarınızdaki her iOS sürümünü Xcode tanımalıdır. Logda `iOS X.Y is not
installed` yazarsa o platformu **Xcode → Settings → Components**'tan kurun.
Xcode güncellemesinden sonra Xcode'u bir kez açın.

### Adım 2 — Her iPhone/iPad'i hazırla

1. **Veri** kablosuyla doğrudan ya da güç destekli bir hub ile bağlayın
   ([Donanım](./hardware.md#türkçe)).
2. Kilidini açın, *Bu Bilgisayara Güvenilsin mi?* sorusunda **Güven**'e dokunun
   ve cihaz şifresini girin.
3. Xcode'un cihazla eşleşip onu hazırlaması için **Xcode → Open Developer Tool →
   Device Hub**'ı bir kez açın (eski Xcode: **Window → Devices and Simulators**).
   Cihazda *Preparing* yazısı kaybolana kadar bekleyin.
4. **Geliştirici Modu**'nu açın: **Ayarlar → Gizlilik ve Güvenlik → Geliştirici
   Modu**. Cihaz yeniden başlar; açıldıktan sonra soruyu onaylayın.
5. **Ayarlar → Ekran ve Parlaklık → Otomatik Kilit → Asla** yapın. Kilitli cihaz
   kontrol edilemez (*Development services need to be enabled. Ensure that the
   device is unlocked*). Mercury uyuyan cihazı biri alınca uyandırır, ama parola
   giremez.
6. Mac'in cihazı gördüğünü kontrol edin. İlk listede cihazın yanında `unavailable`
   değil, `connected` veya `available` yazmalıdır; bu liste yalnızca iOS 17 ve üstünü
   tanır. İkinci listede UDID'si bulunmalıdır:

   ```bash
   xcrun devicectl list devices
   idevice_id -l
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

Sertifika bulamazsa Xcode'da bir tane oluşturun: **Xcode → Settings → Apple
Accounts** (eski sürümlerde **Accounts**) bölümünde Apple ID'nizi ve ekibinizi
seçin, sonra **Manage Certificates → + → Apple Development**. Ardından komutu
yeniden çalıştırın; ekibiniz ve ID'si artık listede görünür.

Ekibinizi kaydedin; `TEAM_ID` yerine 10 karakterlik ID'sini yazın:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID
```

Bu ekip WebDriverAgent'ı daha önce bir bundle ID ile imzaladıysa, mevcut
provisioning profile'ın kullanılması için onu da verin:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID com.facebook.WebDriverAgentRunner
```

Ayar `~/.mercury-farm/.ios-provider.env` dosyasına yazılır ve her güncellemede
korunur. Team'i Xcode projesinin içinde ayarlamayın; o kopya güncellemelerde
değişir.

Her cihazın bu ekibe bir kez **kaydedilmesi** gerekir. Kayıtlı olmayan cihazın
kartında **Register the device with your Apple developer team** (*Cihazı Apple
geliştirici ekibinize kaydedin*) yazar. Şunlardan birini yapın:

- Xcode'da otomatik imzalanan herhangi bir projeyi açın, çalıştırma hedefi olarak
  cihazı seçin ve **Signing & Capabilities** altındaki **Register Device**'a
  tıklayın.
- UDID'sini Apple geliştirici portalında **Devices** altına ekleyin.
- Yeni cihazları Mercury kaydetsin: `IOS_WDA_REGISTER_DEVICES=1` yapın
  ([Ayarlar](#ayarlar)). Apple, ekip başına yıllık cihaz sayısını sınırlar.

Mercury her dakika yeniden dener; cihazı çıkarıp takarsanız hemen dener.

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
| RemoteXPC tüneli (root LaunchDaemon) | iOS 27+ ve tvOS 27+ yerel ekranı. **`sudo` sorduğunda macOS şifrenizi girin** |
| Dokunma yardımcısı (`~/.mercury-farm/native/fastinput-helper`) | iOS 27+'da dokunma ve tuşlar; Xcode ile kaynaktan derlenir |
| Yönetilen Appium sunucusu | Inspector sekmesi ve Appium testleri ([Appium](./appium-integration.md#türkçe)) |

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
**Preparing** (*Hazırlanıyor*) görünür.

Sonradan taktığınız bir iPhone veya iPad görünmezse
`~/.mercury-farm/mercury ios-auto` komutunu yeniden çalıştırın: provider, kendisi
başladıktan sonra takılan bir cihazı görmeyebilir.

### iOS 27 ve üstü

- **Tünel:** ekran, root olarak çalışan bir RemoteXPC tüneli üzerinden
  CoreDevice'tan gelir. `ios-auto` ve `update` onu kurar. Elle yönetmek için
  `~/.mercury-farm/mercury ios-tunnel install|status|uninstall`. Log:
  `/Library/Logs/mercury-ios-tunnel.log`. Tünel yoksa ekran açılmaz; bu
  cihazlarda WDA yedeği yoktur.
- **Dokunma yardımcısı:** `ios-auto` ilk çalıştığında ve bir Mercury güncellemesi
  onu değiştirdiğinde sabitlenmiş kaynaktan derlenir (github.com erişimi
  gerekir). Apple'ın özel framework'lerini kullandığı için büyük Xcode veya macOS
  güncellemelerinden sonra yeniden derleyin:

  ```bash
  bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput
  ```

- **Yazma**, telefonda **Ayarlar → Genel → Klavye → Klavyeler** altındaki ilk
  klavyenin düzenini kullanır. Emoji, birden çok satır ve 200 karakterden uzun
  metinler ise yapıştırılır; iOS bunun için izin isteyebilir.
- **Sistem uyarıları** (örneğin izin soruları) canlı ekranda görünmez ve yanıtlanana
  kadar bütün dokunmaları engeller. Ekranın altındaki **Alerts**, açık olan uyarıyı
  düğmeleriyle gösterir.
- **WDA** yalnızca Appium, Inspector sekmesi veya MCP cihazı kullanırken, kısa süreliğine
  de **Alerts** için çalışır. Otomasyon cihazı kullanırken manuel giriş durur.
- Tünel bozulursa worker tünel daemon'undan tüneli yeniden kurmasını ister ve bir
  kez daha dener. Ekran siyah kalırsa cihazı yeniden açın.

### iOS 27 altı

- WDA cihaz worker'ıyla birlikte başlar; hem ekranı hem dokunmayı sağlar.
  Appium, Inspector sekmesi ve MCP aynı WDA'yı paylaşır.
- İmzalama ekibi zorunludur; yoksa cihaz hazır olmaz ve kartında **Xcode cannot
  sign WebDriverAgent: save your signing team on the Mac** (*Xcode,
  WebDriverAgent'ı imzalayamıyor: Mac'te imzalama ekibinizi kaydedin*) yazar.
- Cihazın kilidini açık tutun (Otomatik Kilit **Asla**).
- **Pano:** iOS panoyu yalnızca açık olan uygulamaya kullandırır. Telefondan ya da
  telefona kopyaladığınızda WebDriverAgent kısa bir an öne gelir, denediğiniz
  uygulama ardından kendiliğinden geri döner.
- İsteğe bağlı, deneysel: `~/.mercury-farm/config/variables.env` içinde
  `IOS_SCREEN_CAPTURE_MODE=auto`, USB ekran yansıtmayla yaklaşık 30 fps verir;
  bkz. [Görüntü akışı](./streaming.md#türkçe).

### Simülatörler ve iPhone Duo

1. `~/.mercury-farm/config/variables.env` dosyasına `IOS_ALLOW_SIMULATORS=1`
   ekleyip `~/.mercury-farm/mercury ios-auto` çalıştırın. Simülatörün ekranını
   gösteren ve girdisini alan Meta idb companion eksikse bu komut onu da derler
   (github.com'dan) ve gerekirse XcodeGen ile protobuf'u Homebrew ile kurar.
   Derleme başarısız olursa elle çalıştırın:

   ```bash
   brew install xcodegen protobuf
   bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb
   ```

2. Simülatörleri kendiniz açın (Xcode veya `xcrun simctl boot <UDID>`). Açık her
   simülatör `<ad> (Simulator)` olarak görünür; kapanan simülatör listeden kalkar.
   iOS'u açılana kadar **Preparing** (*Hazırlanıyor*) yazar; en uzun süren, ilk
   açılıştır. Apple TV simülatörleri de çalışır ve gerçek bir
   [Apple TV](./apple-tv.md#türkçe) gibi kumanda tuşlarıyla kontrol edilir;
   imzalama ve idb gerekmez.

Telefondan farkları:

- Uygulama, simülatör için derlenmiş `.app`'i içeren bir `.zip` ya da cihaz için
  derlenmiş bir `.ipa` olabilir. Mercury `.ipa`'yı Apple silicon'lu Mac'te
  dönüştürür.
- Türkçe harfler ve emoji yapıştırılır; iOS bunun için izin isteyebilir. Bir
  bağlantı uygulama açmadan önce de sorar.

iPhone Duo simülatöründe **Dashboard** sekmesine **Fold** butonları gelir. Sayfa
hangi ekran açıksa onu gösterir ve kontrol eder: telefon kapalıyken dış ekranı,
diğer durumlarda iç ekranı. Simülatör başladıktan sonra Mercury onu bir kez
kendiliğinden açıp kapatabilir, çünkü iOS bazen iki ekranı da açık bırakır. Başka
bir şey kurmanız gerekmez. Yalnızca menteşe hareket etmezse
[AXe](https://github.com/cameroncooke/AXe) kurun; Mercury o zaman menteşe için onu
kullanır. AXe GPL-3.0 lisanslı olduğu için Mercury ile dağıtılmaz:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

### Apple TV (deneysel)

Mercury Apple TV'leri kablosuz, ağ üzerinden kontrol eder. Eşleştirme, ayarlar ve
kullanım [Apple TV](./apple-tv.md#türkçe) rehberindedir.

### Uygulama yükleme

- **Cihazlar:** o cihaz için imzalanmış `.ipa`: provisioning profile'ında cihazın
  UDID'si olan Development ya da Ad Hoc build veya Enterprise build. App Store ve
  TestFlight build'leri yüklenmez.
- **Simülatörler:** simülatör build'ini (`.app`) içeren bir `.zip`. Xcode'da *Any
  iOS Simulator Device* (Apple TV için *Any tvOS Simulator Device*) seçip
  **Product → Build** yapın ve DerivedData içindeki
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
| `IOS_ALLOW_SIMULATORS` | idb kuruluysa ve `IOS_SERIALS` boşsa `1`, değilse `0` | `1` açık simülatörleri de listeler; `0` yalnızca fiziksel cihazları listeler |
| `IOS_SERIALS` | hepsi | Bu provider'ın kullanacağı fiziksel cihazların UDID'leri (virgülle). `IOS_ALLOW_SIMULATORS=1` ayarlıyken dikkate alınmaz |
| `IOS_APPLE_TVS` | yok | Kullanılacak Apple TV'ler: virgülle ayrılmış adlar veya UDID'ler ya da `all`. Aynı Mac'te birden fazla provider varsa bunları shard 0 kullanır |
| `IOS_APPLE_TV_KEYBOARD` | TV'nin klavye dili | tvOS 27 ve üstünde yazarken kullanılan tuş düzeni: `us` veya `tr` (Türkçe Q) |
| `IOS_PROVIDER_SHARD` | `0` | Bu provider'ın numarası; adını ve portlarını değiştirir ([Paralel koşum](./parallel-execution.md#türkçe)) |
| `IOS_PORT_STRIDE` | `1000` | Shard'lar arası port farkı |
| `IOS_WDA_DERIVED_DATA_PATH` | `~/Library/Caches/mercury-farm/wda/<hash>` | WebDriverAgent derleme önbelleği |
| `IOS_WDA_FORCE_BUILD` | `0` | `1` her başlangıçta WDA'yı yeniden derler |
| `IOS_WDA_REGISTER_DEVICES` | `0` | `1` yeni cihazları imzalama ekibine kaydeder. Her cihaz ekibin o yılki yerlerinden birini kullanır |

Görüntü kalitesi ayarları [Görüntü akışı](./streaming.md#türkçe) sayfasında.

### Loglar ve provider'ı durdurma

Bu komut logu ve hata logunu birlikte izler; **Ctrl+C** ile biter:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log ~/.mercury-farm-runtime/ios-provider.launchd.err.log
```

iOS provider'ı kalıcı olarak durdurmak için (aksi halde Mac ile birlikte başlar):

```bash
launchctl bootout gui/$(id -u)/com.mercury.ios-provider || true
launchctl disable gui/$(id -u)/com.mercury.ios-provider || true
rm -f "$HOME/Library/LaunchAgents/com.mercury.ios-provider.plist"
```

`~/.mercury-farm/mercury ios-auto` onu yeniden kurar ve açar. Hata mesajları ve
çözümleri [Sorun giderme](./troubleshooting.md#ios-1) sayfasında.
