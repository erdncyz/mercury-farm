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
idevice_id -l
```

If no device appears, trust prompt and cable/hub quality are the first things to check.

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
- `IOS_ALLOW_SIMULATORS` (default: `0`)
- `IOS_SERIALS` (comma-separated UDIDs)
- `IOS_WDA_REQUEST_TIMEOUT_MS`
- `IOS_WDA_SESSION_TIMEOUT_MS`
- `IOS_WDA_LEAN_MODE`
- `IOS_WDA_DERIVED_DATA_PATH` (default: `~/Library/Caches/mercury-farm/wda/<hash>`): where WebDriverAgent build caches are stored
- `IOS_WDA_FORCE_BUILD` (default: `0`): set to `1` to rebuild WebDriverAgent on every device start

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

The iPhone Duo simulator (Xcode 27) gets Fold buttons (Closed, Partially open, Fully open) in the device panel. WebDriverAgent only sees the Duo's outer screen, so the open Duo is shown and controlled with [AXe](https://github.com/cameroncooke/AXe), a separate command-line tool (GPL-3.0, not shipped with Mercury). Install it on the Mac once:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

The open Duo streams at about 3–4 fps (AXe's screenshot rate). The closed Duo and every other simulator use WebDriverAgent as before. Without AXe, the open Duo shows the outer screen, which is black.

The Rotate left and Rotate right buttons under Fold, and the Portrait and Landscape buttons above the screen, turn the Duo. WebDriverAgent cannot rotate the open Duo's inner screen, so Mercury turns it with AXe; an app that supports only portrait stays in portrait.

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

Without the tunnel, or on iOS 26 and older, the provider keeps using WDA MJPEG; for iOS 27 devices its log says that the tunnel is missing. `mercury ios-tunnel uninstall` removes it. Log: `/Library/Logs/mercury-ios-tunnel.log`.

A tunnel can go stale while it still looks up: the device then resets every connection into it. When a device's native stream fails that way, its worker asks Mercury's tunnel daemon (`127.0.0.1:42315`) to recreate the tunnels and tries once more, which takes a few seconds; the daemon does this at most once every 2 minutes. Other devices streaming natively at that moment switch to WDA MJPEG until their viewer is reopened.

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
idevice_id -l
```

Cihaz görünmüyorsa önce güven onayı ve kablo/hub kalitesini kontrol edin.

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
- `IOS_ALLOW_SIMULATORS` (varsayılan: `0`)
- `IOS_SERIALS` (virgülle ayrılmış UDID)
- `IOS_WDA_REQUEST_TIMEOUT_MS`
- `IOS_WDA_SESSION_TIMEOUT_MS`
- `IOS_WDA_LEAN_MODE`
- `IOS_WDA_DERIVED_DATA_PATH` (varsayılan: `~/Library/Caches/mercury-farm/wda/<hash>`): WebDriverAgent derleme önbelleğinin konumu
- `IOS_WDA_FORCE_BUILD` (varsayılan: `0`): `1` yapılırsa WebDriverAgent her cihaz açılışında yeniden derlenir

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

iPhone Duo simülatörüne (Xcode 27) cihaz panelinde Katlama butonları gelir (Kapalı, Yarı açık, Tam açık). WebDriverAgent Duo'nun yalnızca dış ekranını görür; bu yüzden açık Duo, ayrı bir komut satırı aracı olan [AXe](https://github.com/cameroncooke/AXe) ile gösterilir ve kontrol edilir (GPL-3.0, Mercury ile gelmez). Mac'e bir kez kurun:

```bash
brew tap cameroncooke/axe && brew install cameroncooke/axe/axe
```

Açık Duo yaklaşık 3–4 fps akar (AXe'nin ekran görüntüsü hızı). Kapalı Duo ve diğer simülatörler eskisi gibi WebDriverAgent kullanır. AXe yoksa açık Duo'da kapalı olan dış ekran, yani siyah görüntü görünür.

Katlama'nın altındaki Sola döndür ve Sağa döndür butonları ile ekranın üstündeki Dikey ve Yatay butonları Duo'yu döndürür. WebDriverAgent açık Duo'nun iç ekranını döndüremez; bu yüzden Mercury iç ekranı AXe ile döndürür. Yalnızca dikey destekleyen bir uygulama dikey kalır.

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

Tünel yoksa veya cihaz iOS 26 ve öncesindeyse provider WDA MJPEG kullanmaya devam eder; iOS 27 cihazlar için logda tünelin eksik olduğu yazar. `mercury ios-tunnel uninstall` tüneli kaldırır. Log: `/Library/Logs/mercury-ios-tunnel.log`.

Tünel çalışıyor görünürken bozulabilir: cihaz bu durumda tünelin içinden gelen her bağlantıyı sıfırlar. Bir cihazın yerel akışı bu şekilde düşerse worker, Mercury'nin tünel daemon'undan (`127.0.0.1:42315`) tünelleri yeniden kurmasını ister ve bir kez daha dener; bu birkaç saniye sürer. Daemon bunu en fazla 2 dakikada bir yapar. O sırada yerel akış kullanan diğer cihazlar, görüntüleyicileri yeniden açılana kadar WDA MJPEG'e geçer.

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
