# Troubleshooting (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Start here

```bash
~/.mercury-farm/mercury status
```

It lists the Docker services, the iOS provider, the WDA signing team, the iOS
27+ touch input helper, the Appium server and whether Android tests through
Appium are ready. Logs:

| Component | Where |
|---|---|
| Docker services | `~/.mercury-farm/mercury logs [service]`, or the **Logs** page (admins) |
| iOS provider and iOS devices | `~/.mercury-farm-runtime/ios-provider.launchd.out.log` and `.err.log` |
| Appium server | `~/.mercury-farm/appium/appium.log` |
| RemoteXPC tunnel | `/Library/Logs/mercury-ios-tunnel.log` |

Follow the iOS log while you reproduce a problem:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
```

Service-by-service log hints: [Docker services and logs](./docker-logs.md).

### Installation, Docker and the UI

| Symptom | Fix |
|---|---|
| `Cannot connect to the Docker daemon` | `open -a Docker`, wait until it runs, then `~/.mercury-farm/mercury up`. |
| UI does not open on `https://localhost` | Open `https://<MERCURY_DOMAIN>`, the address `mercury up` printed. |
| Browser warns about the certificate | Expected: the certificate is created on the Mac. Trust it once per computer: run `mercury cert` and follow the commands it prints. |
| `Mercury did not become healthy within 180 seconds` | `~/.mercury-farm/mercury status` names the stopped service; check it with `~/.mercury-farm/mercury logs <service>`. |
| `https://<MERCURY_DOMAIN>` opens on other computers but not on the Mercury Mac itself | A company VPN client on the Mac (for example GlobalProtect) blocks connections to the Mac's own network address. Disconnect the VPN, or for local testing set `MERCURY_DOMAIN_MODE=manual` and `MERCURY_DOMAIN=localhost` in `~/.mercury-farm/config/variables.env`, then run `~/.mercury-farm/mercury up` and `~/.mercury-farm/mercury ios-auto`. Other computers cannot use `localhost`: set `MERCURY_DOMAIN_MODE=auto` again when you are done. |
| A device stays on *Connecting* after `mercury up` or `mercury update` | The page still holds the old connection: reload the tab. |

### iOS

| Symptom | Fix |
|---|---|
| An iPhone is plugged in but not in the device list | Unlock it and tap **Trust**. `idevice_id -l` must list its UDID. If `xcrun devicectl list devices` shows it connected but `idevice_id -l` does not, usbmuxd is stuck: run `sudo kill $(pgrep -x usbmuxd)` (macOS restarts it and Mercury reconnects) or replug the cable. |
| `iOS provider LaunchAgent: not installed` | `~/.mercury-farm/mercury ios-auto` |
| Device keeps returning to **Preparing**; log: `Signing for "WebDriverAgentRunner" requires a development team` | `~/.mercury-farm/mercury wda-signing` lists teams; save one with `~/.mercury-farm/mercury wda-signing TEAM_ID`. |
| Log: `iOS X.Y is not installed. Please download and install the platform` | Install that platform in **Xcode → Settings → Components**. |
| Log: `Development services need to be enabled. Ensure that the device is unlocked`, or `Device is busy (Connecting to …)` | Unlock the device, set Auto-Lock to **Never**, check **Developer Mode**, and wait until Xcode finishes preparing it (first connection after an iOS update). |
| WDA does not start with a free Apple ID | On the device: **Settings → General → VPN & Device Management** → trust your Apple ID. |
| The provider starts again after you stopped Docker | Stop it permanently as in [iOS devices](./ios-setup.md#logs-and-stopping-the-provider). |

**iOS 27 and later**

| Symptom | Fix |
|---|---|
| **Unable to start the device screen stream** | `~/.mercury-farm/mercury ios-tunnel status`; if it is not `running`: `~/.mercury-farm/mercury ios-tunnel install` (asks for the macOS password). |
| Simulator (iPhone Duo too) is Available but opens to a blank screen; log: `idb_companion ENOENT` or `idb_companion is not installed` | `brew install xcodegen protobuf`, then `bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb`. No restart needed. |
| Screen shows, taps do nothing; log: `fastinput-helper ENOENT` or `Physical input unavailable` | `~/.mercury-farm/mercury ios-auto`, or `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Taps stopped after an Xcode or macOS update | Rebuild the helper: `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Screen stays black after the device was replugged | Reopen the device; the worker recreates a stale tunnel once. Otherwise `~/.mercury-farm/mercury ios-tunnel install`. |

**Below iOS 27**

| Symptom | Fix |
|---|---|
| **Unable to start the device screen stream** | Update Mercury to v0.20.1 or later and save a WDA signing team. |
| Screen is slow (about 15–20 fps) | Expected: these devices have no native stream. Optional experimental mirroring: [Screen streaming](./streaming.md). |

### Android

| Symptom | Fix |
|---|---|
| `adb devices` shows `unauthorized` | Unlock the device and accept *Allow USB debugging?* with **Always allow from this computer**. |
| `adb devices` lists the device but Mercury does not | On a trusted network set `MERCURY_ADB_DOCKER_ACCESS=true` in `~/.mercury-farm/config/variables.env`, then `~/.mercury-farm/mercury up`. |
| Device drops with **Device was disconnected** when you click **Use** or a test starts | Update Mercury to v0.20.3 or later. Then on the Mac run `adb devices` and `adb disconnect HOST:PORT` for every old network entry. |
| `adb connect` from your machine says `failed to authenticate` or `unauthorized` | Add your machine's `~/.android/adbkey.pub` under **Settings → Keys → ADB Keys**. |
| Device disappears after a while | Use a powered hub and a short data cable; turn on **Stay awake** and **Disable adb authorization timeout** ([Android devices](./android-setup.md)). |

### Appium

| Symptom | Fix |
|---|---|
| `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate`, `PKIX path building failed` | Use `http://<MERCURY_DOMAIN>/appium` (port 80, SSL off), also for the API base URL. |
| Cannot connect to `<MERCURY_DOMAIN>:4723` | Port 4723 is only open on the Mercury Mac. Use `http://<MERCURY_DOMAIN>/appium`. |
| **Could not start Appium Inspector**, or the Inspector tab opens without a session | `~/.mercury-farm/mercury appium`; then `curl http://127.0.0.1:4723/appium/status` on the Mac and `~/.mercury-farm/appium/appium.log`. iOS needs a saved signing team. |
| Android: *The device rejected the ADB key of the Appium host*, or *The remote ADB endpoint … did not become ready: error: device offline* | `~/.mercury-farm/mercury update`. Mercury then trusts its own Mac's ADB key; `mercury status` shows `Mercury Mac ADB key: trusted for Appium`. |
| Android: `Could not find a driver`, SDK or *ANDROID_HOME* errors | `~/.mercury-farm/mercury appium` installs Java 17 and the Android SDK; `mercury status` shows `Android Appium: ready` ([Android with Appium](./android-setup.md#android-with-appium)). |
| Android (Xiaomi, Redmi, POCO): *Cannot start the 'io.appium.settings' application* | On the device: **Developer options → Install via USB** and **USB debugging (Security settings)**. |

More Appium cases: [Appium, troubleshooting](./appium-integration.md#troubleshooting).

### Update

| Symptom | Fix |
|---|---|
| Update stopped at the `sudo` prompt over SSH | Connect with `ssh -t`, or run `~/.mercury-farm/mercury ios-tunnel install` later in a terminal. |
| A check failed and the update rolled back | The previous release is running again. Look at the printed service, fix it, run `mercury update` again. |
| `WDA signing team: not set` after an update | Save it once with `~/.mercury-farm/mercury wda-signing TEAM_ID`; it is kept from then on. |
| `~/.mercury-farm/current/WebDriverAgent` is empty (releases v0.4.1–v0.4.2) | `bash ~/.mercury-farm/current/scripts/fetch-wda.sh --force`, then `~/.mercury-farm/mercury ios-auto`. |

Still stuck? [Open an issue](https://github.com/erdncyz/mercury-farm/issues) with
the output of `mercury status` and the relevant log lines.

---

## Türkçe

### Buradan başlayın

```bash
~/.mercury-farm/mercury status
```

Docker servislerini, iOS provider'ı, WDA imzalama ekibini, iOS 27+ dokunma
yardımcısını, Appium sunucusunu ve Appium ile Android testlerinin hazır olup
olmadığını listeler. Loglar:

| Bileşen | Yer |
|---|---|
| Docker servisleri | `~/.mercury-farm/mercury logs [servis]` veya **Logs** sayfası (admin) |
| iOS provider ve iOS cihazlar | `~/.mercury-farm-runtime/ios-provider.launchd.out.log` ve `.err.log` |
| Appium sunucusu | `~/.mercury-farm/appium/appium.log` |
| RemoteXPC tüneli | `/Library/Logs/mercury-ios-tunnel.log` |

Sorunu tekrar üretirken iOS logunu izleyin:

```bash
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log | grep -v DB_URL_DEBUG
```

Servis bazında log ipuçları: [Docker servisleri ve loglar](./docker-logs.md).

### Kurulum, Docker ve arayüz

| Belirti | Çözüm |
|---|---|
| `Cannot connect to the Docker daemon` | `open -a Docker`, çalışmasını bekleyin, sonra `~/.mercury-farm/mercury up`. |
| Arayüz `https://localhost`'ta açılmıyor | `mercury up`'ın yazdığı `https://<MERCURY_DOMAIN>` adresini açın. |
| Tarayıcı sertifika uyarısı veriyor | Normal: sertifika Mac'te üretilir. Her bilgisayarda bir kez güvenilir olarak ekleyin: `mercury cert` çalıştırıp yazdırdığı komutları izleyin. |
| `Mercury did not become healthy within 180 seconds` | `~/.mercury-farm/mercury status` duran servisi gösterir; `~/.mercury-farm/mercury logs <servis>` ile bakın. |
| `https://<MERCURY_DOMAIN>` diğer bilgisayarlarda açılıyor ama Mercury Mac'inin kendisinde açılmıyor | Mac'teki şirket VPN istemcisi (örneğin GlobalProtect) Mac'in kendi ağ adresine giden bağlantıları engelliyor. VPN'i kapatın ya da yerel test için `~/.mercury-farm/config/variables.env` içinde `MERCURY_DOMAIN_MODE=manual` ve `MERCURY_DOMAIN=localhost` yapıp `~/.mercury-farm/mercury up` ve `~/.mercury-farm/mercury ios-auto` çalıştırın. Diğer bilgisayarlar `localhost` kullanamaz: işiniz bitince `MERCURY_DOMAIN_MODE=auto` yapın. |
| `mercury up` veya `mercury update` sonrası cihaz *Connecting* durumunda kalıyor | Sayfa eski bağlantıyı tutuyor: sekmeyi yenileyin. |

### iOS

| Belirti | Çözüm |
|---|---|
| iPhone takılı ama cihaz listesinde yok | Kilidini açıp **Güven**'e dokunun. `idevice_id -l` UDID'yi listelemelidir. `xcrun devicectl list devices` cihazı bağlı gösterip `idevice_id -l` göstermiyorsa usbmuxd takılmıştır: `sudo kill $(pgrep -x usbmuxd)` çalıştırın (macOS yeniden başlatır, Mercury yeniden bağlanır) veya kabloyu çıkarıp takın. |
| `iOS provider LaunchAgent: not installed` | `~/.mercury-farm/mercury ios-auto` |
| Cihaz sürekli **Preparing**'e dönüyor; log: `Signing for "WebDriverAgentRunner" requires a development team` | `~/.mercury-farm/mercury wda-signing` ekipleri listeler; birini `~/.mercury-farm/mercury wda-signing TEAM_ID` ile kaydedin. |
| Log: `iOS X.Y is not installed. Please download and install the platform` | O platformu **Xcode → Settings → Components**'tan kurun. |
| Log: `Development services need to be enabled. Ensure that the device is unlocked` veya `Device is busy (Connecting to …)` | Cihazın kilidini açın, Otomatik Kilit'i **Asla** yapın, **Geliştirici Modu**'nu kontrol edin ve Xcode'un cihazı hazırlamasını bekleyin (iOS güncellemesinden sonraki ilk bağlantı). |
| Ücretsiz Apple ID ile WDA başlamıyor | Cihazda: **Ayarlar → Genel → VPN ve Aygıt Yönetimi** → Apple ID'nize güvenin. |
| Docker'ı durdurduktan sonra provider yine başlıyor | [iOS cihazlar](./ios-setup.md#loglar-ve-providerı-durdurma)'daki gibi kalıcı olarak durdurun. |

**iOS 27 ve üstü**

| Belirti | Çözüm |
|---|---|
| **Unable to start the device screen stream** | `~/.mercury-farm/mercury ios-tunnel status`; `running` değilse `~/.mercury-farm/mercury ios-tunnel install` (macOS şifresini sorar). |
| Simülatör (iPhone Duo dahil) Available görünüyor ama ekran boş açılıyor; log: `idb_companion ENOENT` veya `idb_companion is not installed` | `brew install xcodegen protobuf`, ardından `bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb`. Yeniden başlatma gerekmez. |
| Ekran görünüyor, dokunma çalışmıyor; log: `fastinput-helper ENOENT` veya `Physical input unavailable` | `~/.mercury-farm/mercury ios-auto` ya da `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Xcode veya macOS güncellemesinden sonra dokunma durdu | Yardımcıyı yeniden derleyin: `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Cihaz çıkarılıp takıldıktan sonra ekran siyah | Cihazı yeniden açın; worker bozuk tüneli bir kez yeniden kurar. Olmazsa `~/.mercury-farm/mercury ios-tunnel install`. |

**iOS 27 altı**

| Belirti | Çözüm |
|---|---|
| **Unable to start the device screen stream** | Mercury'yi v0.20.1 veya sonrasına güncelleyin ve WDA imzalama ekibini kaydedin. |
| Ekran yavaş (yaklaşık 15–20 fps) | Normal: bu cihazlarda yerel akış yok. İsteğe bağlı deneysel yansıtma: [Görüntü akışı](./streaming.md#türkçe). |

### Android

| Belirti | Çözüm |
|---|---|
| `adb devices` `unauthorized` gösteriyor | Cihazın kilidini açıp *USB hata ayıklamaya izin verilsin mi?* sorusunu **Bu bilgisayardan her zaman izin ver** ile onaylayın. |
| `adb devices` cihazı listeliyor ama Mercury göstermiyor | Güvenilir ağda `~/.mercury-farm/config/variables.env` içinde `MERCURY_ADB_DOCKER_ACCESS=true` yapıp `~/.mercury-farm/mercury up` çalıştırın. |
| **Use**'a tıklayınca veya test başlayınca cihaz **Device was disconnected** ile düşüyor | Mercury'yi v0.20.3 veya sonrasına güncelleyin. Sonra Mac'te `adb devices` çalıştırıp eski her ağ kaydı için `adb disconnect HOST:PORT` yapın. |
| Kendi makinenizden `adb connect` `failed to authenticate` veya `unauthorized` diyor | Makinenizin `~/.android/adbkey.pub` dosyasını **Settings → Keys → ADB Keys**'e ekleyin. |
| Cihaz bir süre sonra kayboluyor | Güçlü hub ve kısa veri kablosu kullanın; **Uyanık kal** ve **ADB yetkilendirme zaman aşımını devre dışı bırak**'ı açın ([Android cihazlar](./android-setup.md#türkçe)). |

### Appium

| Belirti | Çözüm |
|---|---|
| `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate`, `PKIX path building failed` | API adresi dahil `http://<MERCURY_DOMAIN>/appium` kullanın (port 80, SSL kapalı). |
| `<MERCURY_DOMAIN>:4723`'e bağlanılamıyor | 4723 yalnızca Mercury Mac'inde açıktır. `http://<MERCURY_DOMAIN>/appium` kullanın. |
| **Could not start Appium Inspector** ya da Inspector sekmesi oturumsuz açılıyor | `~/.mercury-farm/mercury appium`; sonra Mac'te `curl http://127.0.0.1:4723/appium/status` ve `~/.mercury-farm/appium/appium.log`. iOS'ta imzalama ekibi kayıtlı olmalıdır. |
| Android: *The device rejected the ADB key of the Appium host* veya *The remote ADB endpoint … did not become ready: error: device offline* | `~/.mercury-farm/mercury update`. Mercury ardından kendi Mac'inin ADB anahtarına güvenir; `mercury status` `Mercury Mac ADB key: trusted for Appium` gösterir. |
| Android: `Could not find a driver`, SDK veya *ANDROID_HOME* hataları | `~/.mercury-farm/mercury appium` Java 17 ve Android SDK'yı kurar; `mercury status` `Android Appium: ready` gösterir ([Appium ile Android](./android-setup.md#appium-ile-android)). |
| Android (Xiaomi, Redmi, POCO): *Cannot start the 'io.appium.settings' application* | Cihazda: **Geliştirici seçenekleri → USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik ayarları)**. |

Diğer Appium durumları: [Appium, sorun giderme](./appium-integration.md#sorun-giderme).

### Güncelleme

| Belirti | Çözüm |
|---|---|
| SSH üzerinden güncelleme `sudo` sorusunda kaldı | `ssh -t` ile bağlanın ya da sonra terminalde `~/.mercury-farm/mercury ios-tunnel install` çalıştırın. |
| Bir kontrol başarısız oldu ve güncelleme geri alındı | Önceki sürüm yeniden çalışıyor. Yazılan servisi düzeltip `mercury update`'i tekrar çalıştırın. |
| Güncellemeden sonra `WDA signing team: not set` | Bir kez `~/.mercury-farm/mercury wda-signing TEAM_ID` ile kaydedin; sonrasında korunur. |
| `~/.mercury-farm/current/WebDriverAgent` boş (v0.4.1–v0.4.2 sürümleri) | `bash ~/.mercury-farm/current/scripts/fetch-wda.sh --force`, ardından `~/.mercury-farm/mercury ios-auto`. |

Çözülmedi mi? `mercury status` çıktısı ve ilgili log satırlarıyla
[issue açın](https://github.com/erdncyz/mercury-farm/issues).
