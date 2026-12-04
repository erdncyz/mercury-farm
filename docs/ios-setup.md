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

### Native screen stream (iOS 27+)

iOS 27 devices can stream their screen natively at full resolution instead of through WDA screenshots. This needs a RemoteXPC tunnel, which runs as a root LaunchDaemon. `mercury ios-auto` and `mercury update` install it, or update it to the version Mercury pins, and ask for the sudo password when they do. Without a terminal (or if sudo is declined) they only print a warning. To manage it by hand:

```bash
~/.mercury-farm/mercury ios-tunnel install    # asks for the sudo password, restarts the provider
~/.mercury-farm/mercury ios-tunnel status
```

Without the tunnel, or on iOS 26 and older, the provider keeps using WDA MJPEG; for iOS 27 devices its log says that the tunnel is missing. `mercury ios-tunnel uninstall` removes it. Log: `/Library/Logs/mercury-ios-tunnel.log`.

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

### Yerel ekran akışı (iOS 27+)

iOS 27 cihazlar ekranlarını WDA ekran görüntüleri yerine tam çözünürlükte yerel olarak aktarabilir. Bunun için root LaunchDaemon olarak çalışan bir RemoteXPC tüneli gerekir. `mercury ios-auto` ve `mercury update` tüneli kurar ya da Mercury'nin sabitlediği sürüme günceller; bunu yaparken sudo şifresini sorar. Terminal yoksa (veya sudo reddedilirse) yalnızca uyarı yazar. Elle yönetmek için:

```bash
~/.mercury-farm/mercury ios-tunnel install    # sudo şifresini sorar, provider'ı yeniden başlatır
~/.mercury-farm/mercury ios-tunnel status
```

Tünel yoksa veya cihaz iOS 26 ve öncesindeyse provider WDA MJPEG kullanmaya devam eder; iOS 27 cihazlar için logda tünelin eksik olduğu yazar. `mercury ios-tunnel uninstall` tüneli kaldırır. Log: `/Library/Logs/mercury-ios-tunnel.log`.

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
