# iOS Setup (EN + TR)

This document focuses on iOS-specific setup and troubleshooting.

---

## English

### What runs where?

- Docker services: API/UI/WebSocket/provider (Android path)
- Host macOS service: iOS provider (`~/.mercury-farm/mercury ios`)
- Why host: iOS automation depends on Xcode tooling and USB access

### Minimum checks

```bash
xcodebuild -version
xcrun devicectl list devices
```

If no device appears, trust prompt and cable/hub quality are the first things to check.

### Native manual control

From the project root on the provider Mac, use the selected full Xcode installation, XcodeGen, protobuf and Node 22. Build the pinned helpers as the provider user.

```bash
npm ci
bash scripts/install-ios-native.sh
```

Use the optional argument `idb` or `fastinput` to install only one helper. The default location is `~/.mercury-farm/native`. Set `IOS_IDB_COMPANION` and `IOS_FAST_INPUT` to override executable paths. Fast Input depends on private Apple frameworks. Recheck it after Xcode or macOS upgrades.

Deploy API, WebSocket, UI and provider together. The device protocol now distinguishes Inspector and automation requests. Opening a screen never launches WDA. Simulators use Meta idb over a private Unix socket. Real devices use RemoteXPC video and Fast Input. Manual gestures support a single contact. The browser needs WebRTC or WebSocket H.264 decoding.

Appium, MCP and explicit REST remote connections start WDA on demand. For locators open the **Appium Inspector** tab and click **Start Inspector**; Mercury starts WDA and opens Inspector with the session running (see [Appium integration](appium-integration.md#built-in-appium-inspector-tab)). For your own Appium, use the URL shown there as `appium:webDriverAgentUrl`. Use the device UDID and `appium:useNewWDA=false`. The Appium host must be able to resolve the target. Manual input pauses until the endpoint stops or the device is released. Closing a viewer leaves automation running. Physical automation still requires a valid signing certificate and profile. Save the signing team once with `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]`; run it without arguments to list the teams of the Mac's certificates.

### Start iOS provider (manual)

```bash
~/.mercury-farm/mercury ios
```

### Start iOS provider (persistent LaunchAgent)

```bash
~/.mercury-farm/mercury ios-auto
```

### Useful runtime variables

- `IOS_PROVIDER_SHARD` (default: `0`)
- `IOS_PORT_STRIDE` (default: `1000`)
- `IOS_ALLOW_SIMULATORS` defaults to `1` when idb is installed and no serial filter is set. Set `0` for physical devices only.
- `IOS_SERIALS` (comma-separated UDIDs)
- `IOS_WDA_DERIVED_DATA_PATH` (default: `~/Library/Caches/mercury-farm/wda/<hash>`): where WebDriverAgent build caches are stored
- `IOS_WDA_FORCE_BUILD` (default: `0`): set to `1` to rebuild WebDriverAgent on every automation start

WebDriverAgent is built once per device with `xcodebuild build-for-testing`. Later starts launch it from that cache with `test-without-building`, so devices start in parallel. Changing the WDA version, Xcode, or signing settings triggers a new build. If a cached build does not start (for example, the provisioning profile expired), it is rebuilt once.

Example:

```bash
IOS_PROVIDER_SHARD=1 IOS_ALLOW_SIMULATORS=0 ~/.mercury-farm/mercury ios
```

For persistent LaunchAgent settings, add the variables to
`~/.mercury-farm/config/variables.env`, then run
`~/.mercury-farm/mercury ios-auto`.

### Simulators and the iPhone Duo

With `IOS_ALLOW_SIMULATORS=1` the provider lists every booted iOS simulator as "<name> (Simulator)". Boot them on the Mac yourself (Xcode, or `xcrun simctl boot <UDID>`); a simulator that shuts down disappears from the list.

Meta idb supplies video, HID, orientation and hinge commands for supported simulators.

### Installing apps

- Real devices: an `.ipa` signed for that device — a Development or Ad Hoc build whose provisioning profile includes the device UDID, or an Enterprise build. App Store and TestFlight builds do not install.
- Simulators: a `.zip` with the simulator build of the app (`.app`). In Xcode the developer picks "Any iOS Simulator Device", runs Product > Build and zips the `.app` from `Build/Products/Debug-iphonesimulator` in DerivedData.
- Simulators also take a Development, Ad Hoc or Enterprise `.ipa` built for devices. When the simulator rejects it, Mercury marks the app's arm64 code as simulator code with `vtool`, signs it ad hoc and installs it again. The app's entitlements are dropped, so features that need them (for example push notifications or shared keychain groups) may not work. App Store and TestFlight builds are encrypted and cannot be converted.

### Native screen stream (iOS 27+)

iOS 27 devices can stream their screen natively at full resolution instead of through WDA screenshots. This needs a RemoteXPC tunnel, which runs as a root LaunchDaemon. `mercury ios-auto` and `mercury update` install it, or update it to the version Mercury pins, and ask for the sudo password when they do. Without a terminal (or if sudo is declined) they only print a warning. To manage it by hand:

```bash
~/.mercury-farm/mercury ios-tunnel install    # asks for the sudo password, restarts the provider
~/.mercury-farm/mercury ios-tunnel status
```

On iOS 27+ devices manual video uses this tunnel; there is no WDA fallback for them. Physical devices below iOS 27 have no native stream, so they keep the WDA screen and input from Mercury 0.19: WDA starts with the device worker, and Appium, MCP and Inspector share that WDA. `mercury ios-tunnel uninstall` removes the tunnel. Log: `/Library/Logs/mercury-ios-tunnel.log`.

A tunnel can go stale while it still looks up: the device then resets every connection into it. When a device's native stream fails that way, its worker asks Mercury's tunnel daemon (`127.0.0.1:42315`) to recreate the tunnels and tries once more, which takes a few seconds; the daemon does this at most once every 2 minutes. Reconnect affected viewers after tunnel repair.

### Common problems

Provider still auto-starts after Docker is stopped:

```bash
launchctl bootout gui/$(id -u)/com.mercury.ios-provider || true
launchctl disable gui/$(id -u)/com.mercury.ios-provider || true
rm -f "$HOME/Library/LaunchAgents/com.mercury.ios-provider.plist"
pkill -f "mercury.mjs ios-provider" || true
pkill -f WebDriverAgentRunner || true
```

Running `~/.mercury-farm/mercury ios-auto` later re-enables and reinstalls the
LaunchAgent.

### Logs

```bash
tail -f "$HOME/.mercury-farm-runtime/ios-provider.launchd.out.log"
tail -f "$HOME/.mercury-farm-runtime/ios-provider.launchd.err.log"
```

---

## Türkçe

### Ne nerede çalışır?

- Docker servisleri: API/UI/WebSocket/provider (Android yolu)
- Host macOS servisi: iOS provider (`~/.mercury-farm/mercury ios`)
- Neden host: iOS otomasyonu Xcode araçları ve USB erişimi gerektirir

### Minimum kontroller

```bash
xcodebuild -version
xcrun devicectl list devices
```

Cihaz görünmüyorsa önce güven onayı ve kablo/hub kalitesini kontrol edin.

### Yerel manuel kontrol

Sağlayıcının çalıştığı Mac’te tam Xcode, XcodeGen, protobuf ve Node 22 gerekir. Proje kökünde sağlayıcıyı çalıştıran kullanıcıyla yardımcıları derleyin.

```bash
npm ci
bash scripts/install-ios-native.sh
```

Tek yardımcı kurmak için son komuta `idb` veya `fastinput` ekleyin. Varsayılan dizin `~/.mercury-farm/native`. İkili dosyaların konumunu `IOS_IDB_COMPANION` ve `IOS_FAST_INPUT` ile değiştirebilirsiniz. Fast Input özel Apple framework’lerine bağlıdır. Xcode veya macOS güncellemesinden sonra tekrar test edin.

API, WebSocket, UI ve sağlayıcıyı birlikte güncelleyin. Mesaj protokolü artık Inspector ve otomasyon isteklerini ayırır. Ekranı açmak WDA başlatmaz. Simülatörler özel Unix soketi üzerinden Meta idb kullanır. Gerçek cihazlar RemoteXPC görüntüsü ve Fast Input kullanır. Manuel hareketler tek parmak destekler. Tarayıcının WebRTC veya WebSocket üzerinden H.264 oynatabilmesi gerekir.

Appium, MCP ve açık REST bağlantı istekleri WDA’yı gerektiğinde başlatır. Locator için **Appium Inspector** sekmesini açıp **Inspector'ı başlat** düğmesine basın; Mercury WDA'yı başlatır ve Inspector'ı oturum açılmış olarak açar (bkz. [Appium entegrasyonu](appium-integration.md#yerleşik-appium-inspector-sekmesi)). Kendi Appium'unuz için orada görünen adresi `appium:webDriverAgentUrl` olarak verin. Cihaz UDID’sini ve `appium:useNewWDA=false` ayarını kullanın. Appium sunucusu hedef cihazı bulabilmelidir. Bağlantıyı durdurana veya cihazı bırakana kadar manuel giriş durur. İzleme penceresini kapatmak otomasyonu durdurmaz. Fiziksel cihaz otomasyonu için geçerli imzalama sertifikası ve profil gerekir. İmzalama ekibini bir kez `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]` ile kaydedin; argümansız çalıştırınca Mac'teki sertifikaların ekiplerini listeler.

### iOS provider başlatma (manuel)

```bash
~/.mercury-farm/mercury ios
```

### iOS provider başlatma (kalıcı LaunchAgent)

```bash
~/.mercury-farm/mercury ios-auto
```

### Önemli runtime değişkenleri

- `IOS_PROVIDER_SHARD` (varsayılan: `0`)
- `IOS_PORT_STRIDE` (varsayılan: `1000`)
- `IOS_ALLOW_SIMULATORS` idb kuruluysa ve seri numarası filtresi yoksa `1` olur. Yalnızca fiziksel cihazlar için `0` verin.
- `IOS_SERIALS` (virgülle ayrılmış UDID)
- `IOS_WDA_DERIVED_DATA_PATH` (varsayılan: `~/Library/Caches/mercury-farm/wda/<hash>`): WebDriverAgent derleme önbelleğinin konumu
- `IOS_WDA_FORCE_BUILD` (varsayılan: `0`): `1` yapılırsa WebDriverAgent her otomasyon başlangıcında yeniden derlenir

WebDriverAgent her cihaz için bir kez `xcodebuild build-for-testing` ile derlenir. Sonraki açılışlar bu önbellekten `test-without-building` ile başlar, böylece cihazlar paralel açılır. WDA sürümü, Xcode veya imzalama ayarı değişirse yeniden derlenir. Önbellekteki derleme başlamazsa (örneğin provisioning profile süresi dolduysa) bir kez yeniden derlenir.

Örnek:

```bash
IOS_PROVIDER_SHARD=1 IOS_ALLOW_SIMULATORS=0 ~/.mercury-farm/mercury ios
```

Kalici LaunchAgent ayarlari icin degiskenleri
`~/.mercury-farm/config/variables.env` dosyasina ekleyip
`~/.mercury-farm/mercury ios-auto` calistirin.

### Simülatörler ve iPhone Duo

`IOS_ALLOW_SIMULATORS=1` ile provider açık (boot edilmiş) her iOS simülatörünü "<ad> (Simulator)" olarak listeler. Simülatörleri Mac'te kendiniz açın (Xcode veya `xcrun simctl boot <UDID>`); kapatılan simülatör listeden kalkar.

Meta idb desteklenen simülatörlerde görüntü, dokunma, yön ve katlama komutlarını sağlar.

### Uygulama yükleme

- Gerçek cihaz: o cihaz için imzalanmış `.ipa` — provisioning profile'ında cihazın UDID'si olan Development ya da Ad Hoc build veya Enterprise build. App Store ve TestFlight build'leri yüklenmez.
- Simülatör: uygulamanın simülatör build'ini (`.app`) içeren bir `.zip`. Geliştirici Xcode'da "Any iOS Simulator Device" seçip Product > Build yapar ve DerivedData içindeki `Build/Products/Debug-iphonesimulator` altındaki `.app`'i zipler.
- Simülatör, cihazlar için alınmış Development, Ad Hoc veya Enterprise `.ipa`'yı da kabul eder. Simülatör bu build'i reddederse Mercury uygulamanın arm64 kodunu `vtool` ile simülatör kodu olarak işaretler, ad-hoc imzalar ve yeniden kurar. Uygulamanın entitlement'ları düşer; bu yüzden bunlara ihtiyaç duyan özellikler (örneğin push bildirimleri veya paylaşılan keychain grupları) çalışmayabilir. App Store ve TestFlight build'leri şifreli olduğu için dönüştürülemez.

### Yerel ekran akışı (iOS 27+)

iOS 27 cihazlar ekranlarını WDA ekran görüntüleri yerine tam çözünürlükte yerel olarak aktarabilir. Bunun için root LaunchDaemon olarak çalışan bir RemoteXPC tüneli gerekir. `mercury ios-auto` ve `mercury update` tüneli kurar ya da Mercury'nin sabitlediği sürüme günceller; bunu yaparken sudo şifresini sorar. Terminal yoksa (veya sudo reddedilirse) yalnızca uyarı yazar. Elle yönetmek için:

```bash
~/.mercury-farm/mercury ios-tunnel install    # sudo şifresini sorar, provider'ı yeniden başlatır
~/.mercury-farm/mercury ios-tunnel status
```

iOS 27+ cihazlarda manuel görüntü bu tüneli kullanır; bu cihazlarda WDA yedek görüntü kaynağı olarak kullanılmaz. iOS 27 altındaki fiziksel cihazlarda yerel akış yoktur; bu cihazlar Mercury 0.19'daki WDA görüntü ve dokunma yolunu kullanmaya devam eder: WDA cihaz worker'ıyla birlikte başlar, Appium, MCP ve Inspector aynı WDA'yı paylaşır. `mercury ios-tunnel uninstall` tüneli kaldırır. Log: `/Library/Logs/mercury-ios-tunnel.log`.

Tünel çalışıyor görünürken bozulabilir: cihaz bu durumda tünelin içinden gelen her bağlantıyı sıfırlar. Bir cihazın yerel akışı bu şekilde düşerse worker, Mercury'nin tünel daemon'undan (`127.0.0.1:42315`) tünelleri yeniden kurmasını ister ve bir kez daha dener; bu birkaç saniye sürer. Daemon bunu en fazla 2 dakikada bir yapar. Tünel düzeldikten sonra etkilenen görüntüleyicileri yeniden açın.

### Sık sorun

Docker dursa da provider otomatik açılıyorsa:

```bash
launchctl bootout gui/$(id -u)/com.mercury.ios-provider || true
launchctl disable gui/$(id -u)/com.mercury.ios-provider || true
rm -f "$HOME/Library/LaunchAgents/com.mercury.ios-provider.plist"
pkill -f "mercury.mjs ios-provider" || true
pkill -f WebDriverAgentRunner || true
```

Daha sonra `~/.mercury-farm/mercury ios-auto` calistirmak LaunchAgent'i yeniden
etkinlestirir ve kurar.

### Loglar

```bash
tail -f "$HOME/.mercury-farm-runtime/ios-provider.launchd.out.log"
tail -f "$HOME/.mercury-farm-runtime/ios-provider.launchd.err.log"
```
