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
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log
```

Service-by-service log hints: [Docker services and logs](./docker-logs.md).

### Installation, Docker and the UI

| Symptom | Fix |
|---|---|
| `Cannot connect to the Docker daemon` | `open -a Docker`, wait until it runs, then `~/.mercury-farm/mercury up`. |
| Mercury does not open or shows no devices after a restart of the Mac | Start Docker Desktop (`open -a Docker`); Mercury follows within a minute. If it does not, run `~/.mercury-farm/mercury up`. If Android devices are still missing, run `adb devices`. Docker Desktop starts by itself with **Settings → General → Start Docker Desktop when you sign in to your computer**. |
| UI does not open on `https://localhost` | Open `https://<MERCURY_DOMAIN>`, the address `mercury up` printed. |
| `https://<MERCURY_DOMAIN>` opens nowhere (*connection closed*, `ERR_CONNECTION_CLOSED`); `mercury status` says it *drops every connection* | Docker Desktop 4.97 or later: turn on **Settings → Advanced → Allow privileged port forwarding to external machines**, click **Apply**, then `~/.mercury-farm/mercury up`. |
| Mercury does not open, or device screens stay black, since the Mac joined another network; `mercury status` says it *was started with the address …* | The Mac has a new network address. `~/.mercury-farm/mercury up` takes it over and prints it. Then start a running `mercury samsung-tv` again. |
| Browser warns about the certificate | Expected: the certificate is created on the Mac. Trust it once per computer: run `mercury cert` and follow the commands it prints. |
| `Mercury did not become healthy within 180 seconds` | The next line, `Service not running: <service>`, names the service; check it with `~/.mercury-farm/mercury logs <service>`. Without that line all services run, but the page does not answer: check `mercury-app` and `nginx` in the same way. |
| The page stays at *Mercury is starting…* | One of the services does not run; the page waits for `mercury-app`, `mercury-api` and `mercury-auth`. In the list of `~/.mercury-farm/mercury status` a service that does not run is missing or says `Restarting`; check it with `~/.mercury-farm/mercury logs <service>`. |
| `https://<MERCURY_DOMAIN>` opens on other computers but not on the Mercury Mac itself | A company VPN client on the Mac (for example GlobalProtect) blocks connections to the Mac's own network address. Disconnect the VPN, or for local testing set `MERCURY_DOMAIN_MODE=manual` and `MERCURY_DOMAIN=localhost` in `~/.mercury-farm/config/variables.env`, then run `~/.mercury-farm/mercury up`. Other computers cannot use `localhost`: set `MERCURY_DOMAIN_MODE=auto` again when you are done. |
| Somebody does not see a device that others see, for example after an update | Only the people in the device's group see it. Under **Settings → Devices**, **Edit device** shows the group (**Group Origin**); add the person to it under **Settings → Groups**, or move the device to `Common`. |

### iOS

| Symptom | Fix |
|---|---|
| An iPhone is plugged in but not in the device list | Unlock it and tap **Trust**. `idevice_id -l` must list its UDID. If `xcrun devicectl list devices` shows it connected but `idevice_id -l` does not, usbmuxd is stuck: run `sudo kill $(pgrep -x usbmuxd)` (macOS restarts it and Mercury reconnects) or replug the cable. If both commands show it, run `~/.mercury-farm/mercury ios-auto` again: the provider can overlook an iPhone that was plugged in after its start. |
| `iOS provider LaunchAgent: not installed` | Normal with only Android devices. For iPhones, iPads and Apple TVs: `~/.mercury-farm/mercury ios-auto`. |
| **Register the device with your Apple developer team** | The team that signs WebDriverAgent does not know this device. Register it ([iOS devices, step 3](./ios-setup.md#step-3--save-the-webdriveragent-signing-team)). |
| **Look at the device: it may ask for its passcode** | After a restart of the device iOS asks for it once (*Enable UI Automation*). Unlock the device and enter it there. |
| **Turn on Developer Mode on the device** | **Settings → Privacy & Security → Developer Mode**. The device restarts; confirm the prompt after the restart. |
| **Xcode cannot sign WebDriverAgent: save your signing team on the Mac** | `~/.mercury-farm/mercury wda-signing` lists the teams of this Mac; save yours with `~/.mercury-farm/mercury wda-signing TEAM_ID`. If the list is empty, create a certificate first: **Xcode → Settings → Apple Accounts** (older versions: **Accounts**) → your team → **Manage Certificates → + → Apple Development**. |
| **WebDriverAgent could not be built: the log of the iOS provider says why** | Read the lines with `error:` in the [log](./ios-setup.md#logs-and-stopping-the-provider). |
| **WebDriverAgent did not start: the log of the iOS provider says why** | Read the lines after `Testing failed` in the [error log](./ios-setup.md#logs-and-stopping-the-provider). |
| **Unlock the device** | Unlock it and set Auto-Lock to **Never**. |
| **Trust the developer on the device under VPN & Device Management** | With a free Apple ID iOS asks for this once. On the device: **Settings → General → VPN & Device Management** → your Apple ID → **Trust**. |
| Log: `iOS X.Y is not installed. Please download and install the platform` | Install that platform in **Xcode → Settings → Components**. |
| Log: `Development services need to be enabled. Ensure that the device is unlocked`, or `Device is busy (Connecting to …)` | Unlock the device, set Auto-Lock to **Never**, check **Developer Mode**, and wait until Xcode finishes preparing it (first connection after an iOS update). |
| The provider starts again after you stopped Docker | Stop it permanently as in [iOS devices](./ios-setup.md#logs-and-stopping-the-provider). |

**Apple TV**

| Symptom | Fix |
|---|---|
| An Apple TV is not in the device list | The iOS log says why: `knows no Apple TV called` (the name in `IOS_APPLE_TVS` differs or the TV was never paired), `is not paired` (pair it again, also after a tvOS update) or `does not answer` (wake the TV; it must be on the same network, with IPv6 on). See [Apple TV](./apple-tv.md). |
| **Register the device with your Apple developer team** | Register the TV with the signing team ([Apple TV](./apple-tv.md), step 4). |
| tvOS 27 or later: no picture, **This device has no tunnel to its provider**; log: `No RemoteXPC tunnel for this device` | `~/.mercury-farm/mercury ios-tunnel status` must list the TV with `(Apple TV)`. If it does not, wake the TV; if it still does not, pair it again: `~/.mercury-farm/mercury ios-tunnel pair-tv` ([Apple TV](./apple-tv.md), step 7). The tunnel's log says why. |
| Typed letters are wrong, or *The US keyboard of this Apple TV cannot type* | Text must fit the keyboard language of the TV. Change it on the TV, or set `IOS_APPLE_TV_KEYBOARD` to `us` or `tr`. |
| Log: `Network relay … failed: connect EHOSTUNREACH` although the TV is on | macOS keeps background programs off the local network until you allow them: **System Settings → Privacy & Security → Local Network**, turn on the provider's entry (for example `node`), then `~/.mercury-farm/mercury ios-auto`. |
| The picture is slow | Connect the TV by Ethernet, and try a 1080p output (**Settings → Video and Audio → Format**). |
| *No text field is open on the Apple TV* | Select the field and press **OK**. Send the text once the TV shows its keyboard. |

**iOS 27 and later**

| Symptom | Fix |
|---|---|
| **This device has no tunnel to its provider**, or **Unable to start the device screen stream** | `~/.mercury-farm/mercury ios-tunnel status`; if it is not `running`: `~/.mercury-farm/mercury ios-tunnel install` (asks for the macOS password). |
| **A call is in progress on this device** | iOS shares no screen during a call, WhatsApp, FaceTime and Teams included. End the call; the picture comes by itself. |
| Simulator (iPhone Duo too) is Available but opens to a blank screen; log: `idb_companion ENOENT` or `idb_companion is not installed` | `brew install xcodegen protobuf`, then `bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb`. No restart needed. |
| Screen shows, taps do nothing; log: `fastinput-helper ENOENT` or `Physical input unavailable` | `~/.mercury-farm/mercury ios-auto`, or `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Taps stopped after an Xcode or macOS update | Rebuild the helper: `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Taps do nothing, and the log shows no error | A system alert, such as a permission question, may be open: iOS leaves it out of the live screen, and it blocks every touch. Click **Alerts** below the screen and answer it there. If there is none: **Advanced → Repair touch**, and wait some seconds until the page says that touch was set up again. If that does not help either: `~/.mercury-farm/mercury ios-auto`. |
| Typed letters or signs are wrong | Move the keyboard that you use to the top of **Settings → General → Keyboard → Keyboards** on the phone. |
| *Rotate* does nothing | Turn off the orientation lock in the phone's Control Center. The home screen and some apps have no landscape. |
| **WebDriverAgent did not start in time** | The phone may ask for its passcode (*Enable UI Automation*). Enter it on the phone and start again. |
| Screen stays black after the device was replugged | Reopen the device; the worker recreates a stale tunnel once. Otherwise `~/.mercury-farm/mercury ios-tunnel install`. |
| **The device is locked** under a black picture | iOS has turned the screen off. Press **Unlock** beside that text. A device with a passcode then shows its lock screen. Set Auto-Lock to **Never** to keep the screen on. |

**Below iOS 27**

| Symptom | Fix |
|---|---|
| **Unable to start the device screen stream** | Update Mercury to v0.20.1 or later and save a WDA signing team. |
| Screen is slow (about 15–20 fps) | Expected: these devices have no native stream. Optional experimental mirroring: [Screen streaming](./streaming.md). |
| A black window stays at the edge of an iPad's Home Screen after the clipboard was used | The iPad remembers the small window of an earlier WebDriverAgent. Tap that window, open the three dots at its top left and press the green button. Once is enough. |

### Android

| Symptom | Fix |
|---|---|
| `adb devices` shows `unauthorized` | Unlock the device and accept *Allow USB debugging?* with **Always allow from this computer**. |
| No Android device is ready after a restart of the Mac | Run `adb devices` on the Mac. It starts the ADB server, which does not start by itself. With `MERCURY_ADB_DOCKER_ACCESS=true`, run `~/.mercury-farm/mercury up` instead. |
| `adb devices` lists the device but Mercury does not | On a trusted network set `MERCURY_ADB_DOCKER_ACCESS=true` in `~/.mercury-farm/config/variables.env`, then `~/.mercury-farm/mercury up`. |
| Device drops with **Device was disconnected** when you click **Use** or a test starts | Update Mercury to v0.20.3 or later. Then on the Mac run `adb devices` and `adb disconnect HOST:PORT` for every old network entry. |
| `adb connect` from your machine says `failed to authenticate` or `unauthorized` | Add your machine's `~/.android/adbkey.pub` under **Settings → Keys → ADB keys**. If it is there already, run `adb devices` again after a second: a key added before v0.28.0, or accepted in the dialog, is refused for a moment the first time it connects. |
| An Android TV on the network does not appear, or stays offline | Its address must be in `MERCURY_ADB_NETWORK_DEVICES` ([Android TV](./android-setup.md#step-2--prepare-an-android-tv-optional)); then run `~/.mercury-farm/mercury up` and accept the key prompt on the TV. `Cannot connect to network device` in `~/.mercury-farm/mercury logs mercury-provider` gives the reason; after a restart of the TV repeat `adb tcpip 5555`. |
| Someone using an Android device or TV by hand sees *Input from your computer* instead of a keyboard | Mercury types through its own keyboard, which stays selected. `adb -s <serial> shell ime reset` brings the device's keyboard back; Mercury selects its own again when the device reconnects. |
| Device disappears after a while | Use a powered hub and a short data cable; turn on **Stay awake** and **Disable adb authorization timeout** ([Android devices](./android-setup.md)). |

### LG TV and Roku

See the table in [LG TV and Roku](./lg-roku.md#if-something-does-not-work).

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
| `~/.mercury-farm/current/WebDriverAgent` is empty | `~/.mercury-farm/mercury ios-auto` downloads it again. |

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
tail -f ~/.mercury-farm-runtime/ios-provider.launchd.out.log
```

Servis bazında log ipuçları: [Docker servisleri ve loglar](./docker-logs.md#türkçe).

### Kurulum, Docker ve arayüz

| Belirti | Çözüm |
|---|---|
| `Cannot connect to the Docker daemon` | `open -a Docker`, çalışmasını bekleyin, sonra `~/.mercury-farm/mercury up`. |
| Mac yeniden başladıktan sonra Mercury açılmıyor veya cihaz göstermiyor | Docker Desktop'ı başlatın (`open -a Docker`); Mercury bir dakika içinde kendiliğinden gelir. Gelmezse `~/.mercury-farm/mercury up` çalıştırın. Android cihazlar hâlâ görünmüyorsa `adb devices` çalıştırın. Docker Desktop, **Settings → General → Start Docker Desktop when you sign in to your computer** ayarıyla kendiliğinden başlar. |
| Arayüz `https://localhost`'ta açılmıyor | `mercury up`'ın yazdığı `https://<MERCURY_DOMAIN>` adresini açın. |
| `https://<MERCURY_DOMAIN>` hiçbir yerde açılmıyor (*bağlantı kapatıldı*, `ERR_CONNECTION_CLOSED`); `mercury status` *drops every connection* yazıyor | Docker Desktop 4.97 ve üstü: **Settings → Advanced → Allow privileged port forwarding to external machines** ayarını açın, **Apply**'a basın, sonra `~/.mercury-farm/mercury up`. |
| Mac başka bir ağa geçtiğinden beri Mercury açılmıyor ya da cihaz ekranları siyah kalıyor; `mercury status` *was started with the address …* yazıyor | Mac'in ağ adresi değişti. `~/.mercury-farm/mercury up` yeni adresi alır ve yazar. Sonra çalışan bir `mercury samsung-tv` varsa yeniden başlatın. |
| Tarayıcı sertifika uyarısı veriyor | Normal: sertifika Mac'te üretilir. Her bilgisayarda bir kez güvenilir olarak ekleyin: `mercury cert` çalıştırıp yazdırdığı komutları izleyin. |
| `Mercury did not become healthy within 180 seconds` | Bir sonraki satırda çalışmayan servisin adı yazar: `Service not running: <servis>`. Loguna `~/.mercury-farm/mercury logs <servis>` ile bakın. Bu satır yoksa bütün servisler çalışıyor, ama sayfa yanıt vermiyor demektir: aynı şekilde `mercury-app` ve `nginx` loglarına bakın. |
| Sayfa *Mercury is starting…* (*Mercury başlıyor…*) yazısında kalıyor | Servislerden biri çalışmıyor; sayfa `mercury-app`, `mercury-api` ve `mercury-auth` servislerini bekler. Çalışmayan bir servis `~/.mercury-farm/mercury status` listesinde ya hiç görünmez ya da `Restarting` durumundadır; `~/.mercury-farm/mercury logs <servis>` ile inceleyin. |
| `https://<MERCURY_DOMAIN>` diğer bilgisayarlarda açılıyor ama Mercury Mac'inin kendisinde açılmıyor | Mac'teki şirket VPN istemcisi (örneğin GlobalProtect) Mac'in kendi ağ adresine giden bağlantıları engelliyor. VPN'i kapatın ya da yerel test için `~/.mercury-farm/config/variables.env` içinde `MERCURY_DOMAIN_MODE=manual` ve `MERCURY_DOMAIN=localhost` yapıp `~/.mercury-farm/mercury up` çalıştırın. Diğer bilgisayarlar `localhost` kullanamaz: işiniz bitince `MERCURY_DOMAIN_MODE=auto` yapın. |
| Birisi, başkalarının gördüğü bir cihazı görmüyor, örneğin güncellemeden sonra | Cihazı yalnızca grubundaki kişiler görür. Grubu, **Settings → Devices** sekmesindeki **Edit device** düğmesi gösterir (**Group Origin**); kişiyi **Settings → Groups** sekmesinde o gruba ekleyin ya da cihazı `Common`'a taşıyın. |

### iOS

| Belirti | Çözüm |
|---|---|
| iPhone takılı ama cihaz listesinde yok | Kilidini açıp **Güven**'e dokunun. `idevice_id -l` UDID'yi listelemelidir. `xcrun devicectl list devices` cihazı bağlı gösterip `idevice_id -l` göstermiyorsa usbmuxd takılmıştır: `sudo kill $(pgrep -x usbmuxd)` çalıştırın (macOS yeniden başlatır, Mercury yeniden bağlanır) veya kabloyu çıkarıp takın. İki komut da cihazı gösteriyorsa `~/.mercury-farm/mercury ios-auto` komutunu yeniden çalıştırın: provider, kendisi başladıktan sonra takılan bir iPhone'u görmeyebilir. |
| `iOS provider LaunchAgent: not installed` | Yalnızca Android cihazlarınız varsa normaldir. iPhone, iPad ve Apple TV için: `~/.mercury-farm/mercury ios-auto`. |
| **Register the device with your Apple developer team** (*Cihazı Apple geliştirici ekibinize kaydedin*) | WebDriverAgent'ı imzalayan ekip bu cihazı tanımıyor. Cihazı kaydedin ([iOS cihazlar, 3. adım](./ios-setup.md#adım-3--webdriveragent-imzalama-ekibini-kaydet)). |
| **Look at the device: it may ask for its passcode** (*Cihaza bakın: parolasını istiyor olabilir*) | Cihaz yeniden başladıktan sonra iOS bunu bir kez sorar (*Enable UI Automation*). Cihazın kilidini açıp parolayı orada girin. |
| **Turn on Developer Mode on the device** (*Cihazda Geliştirici Modu'nu açın*) | **Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu**. Cihaz yeniden başlar; açılınca çıkan soruyu onaylayın. |
| **Xcode cannot sign WebDriverAgent: save your signing team on the Mac** (*Xcode, WebDriverAgent'ı imzalayamıyor: Mac'te imzalama ekibinizi kaydedin*) | `~/.mercury-farm/mercury wda-signing` bu Mac'teki ekipleri listeler; kendi ekibinizi `~/.mercury-farm/mercury wda-signing TEAM_ID` ile kaydedin. Liste boşsa önce bir sertifika oluşturun: **Xcode → Settings → Apple Accounts** (eski sürümlerde **Accounts**) → ekibiniz → **Manage Certificates → + → Apple Development**. |
| **WebDriverAgent could not be built: the log of the iOS provider says why** (*WebDriverAgent derlenemedi: nedeni iOS provider'ın günlüğünde*) | [Logda](./ios-setup.md#loglar-ve-providerı-durdurma) `error:` geçen satırları okuyun. |
| **WebDriverAgent did not start: the log of the iOS provider says why** (*WebDriverAgent başlamadı: nedeni iOS provider'ın günlüğünde*) | [Hata logunda](./ios-setup.md#loglar-ve-providerı-durdurma) `Testing failed` satırından sonrasını okuyun. |
| **Unlock the device** (*Cihazın kilidini açın*) | Kilidini açın ve Otomatik Kilit'i **Asla** yapın. |
| **Trust the developer on the device under VPN & Device Management** (*Cihazda VPN ve Aygıt Yönetimi altında geliştiriciye güvenin*) | Ücretsiz Apple ID ile iOS bunu bir kez sorar. Cihazda: **Ayarlar → Genel → VPN ve Aygıt Yönetimi** → Apple ID'niz → **Güven**. |
| Log: `iOS X.Y is not installed. Please download and install the platform` | O platformu **Xcode → Settings → Components**'tan kurun. |
| Log: `Development services need to be enabled. Ensure that the device is unlocked` veya `Device is busy (Connecting to …)` | Cihazın kilidini açın, Otomatik Kilit'i **Asla** yapın, **Geliştirici Modu**'nu kontrol edin ve Xcode'un cihazı hazırlamasını bekleyin (iOS güncellemesinden sonraki ilk bağlantı). |
| Docker'ı durdurduktan sonra provider yine başlıyor | [iOS cihazlar](./ios-setup.md#loglar-ve-providerı-durdurma)'daki gibi kalıcı olarak durdurun. |

**Apple TV**

| Belirti | Çözüm |
|---|---|
| Apple TV cihaz listesinde yok | Nedeni iOS logunda yazar: `knows no Apple TV called` (`IOS_APPLE_TVS`'deki ad farklı ya da TV hiç eşleştirilmemiş), `is not paired` (yeniden eşleştirin; tvOS güncellemesinden sonra da gerekir) veya `does not answer` (TV'yi uyandırın; IPv6'sı açık aynı ağda olmalıdır). Bkz. [Apple TV](./apple-tv.md#türkçe). |
| **Register the device with your Apple developer team** (*Cihazı Apple geliştirici ekibinize kaydedin*) | TV'yi imzalama ekibine kaydedin ([Apple TV](./apple-tv.md#türkçe), 4. adım). |
| tvOS 27 ve üstü: görüntü yok, **This device has no tunnel to its provider** (*Bu cihazın sağlayıcısıyla arasında tünel yok*); log: `No RemoteXPC tunnel for this device` | `~/.mercury-farm/mercury ios-tunnel status` TV'yi `(Apple TV)` ile listelemelidir. Listelemiyorsa TV'yi uyandırın; yine olmazsa yeniden eşleştirin: `~/.mercury-farm/mercury ios-tunnel pair-tv` ([Apple TV](./apple-tv.md#türkçe), 7. adım). Nedeni tünelin logunda yazar. |
| Yazılan harfler yanlış ya da *The US keyboard of this Apple TV cannot type* | Metin TV'nin klavye diline uymalıdır. Dili TV'de değiştirin ya da `IOS_APPLE_TV_KEYBOARD` ayarını `us` veya `tr` yapın. |
| TV açık olduğu hâlde log: `Network relay … failed: connect EHOSTUNREACH` | macOS, izin verene kadar arka plan programlarını yerel ağa çıkarmaz: **Sistem Ayarları → Gizlilik ve Güvenlik → Yerel Ağ**'da provider'ın kaydını (örneğin `node`) açın, sonra `~/.mercury-farm/mercury ios-auto` çalıştırın. |
| Görüntü yavaş | TV'yi Ethernet ile bağlayın ve 1080p çıkışı deneyin (**Settings → Video and Audio → Format**). |
| *No text field is open on the Apple TV* (*Apple TV'de açık bir metin alanı yok*) | Metin alanına gelip **OK**'e basın. TV klavyesini gösterince metni gönderin. |

**iOS 27 ve üstü**

| Belirti | Çözüm |
|---|---|
| **This device has no tunnel to its provider** (*Bu cihazın sağlayıcısıyla arasında tünel yok*) ya da **Unable to start the device screen stream** (*Cihaz ekran akışı başlatılamadı*) | `~/.mercury-farm/mercury ios-tunnel status`; `running` değilse `~/.mercury-farm/mercury ios-tunnel install` (macOS şifresini sorar). |
| **A call is in progress on this device** (*Bu cihazda bir arama sürüyor*) | iOS arama sırasında ekranını paylaşmaz; WhatsApp, FaceTime ve Teams aramaları da buna dahildir. Aramayı bitirin, görüntü kendiliğinden gelir. |
| Simülatör (iPhone Duo dahil) **Available** (*Uygun*) görünüyor ama ekran boş açılıyor; log: `idb_companion ENOENT` veya `idb_companion is not installed` | `brew install xcodegen protobuf`, ardından `bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb`. Yeniden başlatma gerekmez. |
| Ekran görünüyor, dokunma çalışmıyor; log: `fastinput-helper ENOENT` veya `Physical input unavailable` | `~/.mercury-farm/mercury ios-auto` ya da `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Xcode veya macOS güncellemesinden sonra dokunma durdu | Yardımcıyı yeniden derleyin: `bash ~/.mercury-farm/current/scripts/install-ios-native.sh fastinput`. |
| Dokunma çalışmıyor, logda da hata yok | Telefonda izin sorusu gibi bir sistem uyarısı açık olabilir: iOS onu canlı ekranda göstermez ve yanıtlanana kadar bütün dokunmaları engeller. Ekranın altındaki **Alerts**'e tıklayıp uyarıyı orada yanıtlayın. Uyarı yoksa **Advanced → Repair touch**; sayfa dokunmanın yeniden ayarlandığını yazana kadar birkaç saniye bekleyin. O da yetmezse: `~/.mercury-farm/mercury ios-auto`. |
| Yazılan harfler ya da işaretler yanlış | Kullandığınız klavyeyi telefonda **Ayarlar → Genel → Klavye → Klavyeler** listesinin başına alın. |
| *Rotate* hiçbir şey yapmıyor | Telefonun Denetim Merkezi'ndeki yön kilidini kapatın. Ana ekranın ve bazı uygulamaların yatay görünümü yoktur. |
| **WebDriverAgent did not start in time** (*WebDriverAgent zamanında başlamadı*) | Telefon parolasını istiyor olabilir (*Enable UI Automation*). Parolayı telefonda girip yeniden başlatın. |
| Cihaz çıkarılıp takıldıktan sonra ekran siyah | Cihazı yeniden açın; worker bozuk tüneli bir kez yeniden kurar. Olmazsa `~/.mercury-farm/mercury ios-tunnel install`. |
| Siyah görüntünün altında **The device is locked** (*Cihaz kilitli*) yazıyor | iOS ekranı kapatmış. Yazının yanındaki **Unlock** düğmesine basın. Parolası olan cihaz bundan sonra kilit ekranını gösterir. Ekranın açık kalması için Otomatik Kilit'i **Asla** yapın. |

**iOS 27 altı**

| Belirti | Çözüm |
|---|---|
| **Unable to start the device screen stream** (*Cihaz ekran akışı başlatılamadı*) | Mercury'yi v0.20.1 veya sonrasına güncelleyin ve WDA imzalama ekibini kaydedin. |
| Ekran yavaş (yaklaşık 15–20 fps) | Normal: bu cihazlarda yerel akış yok. İsteğe bağlı deneysel yansıtma: [Görüntü akışı](./streaming.md#türkçe). |
| Pano kullanıldıktan sonra iPad'in Ana Ekranının kenarında siyah bir pencere kalıyor | iPad, önceki WebDriverAgent'ın küçük penceresini hatırlıyor. O pencereye dokunun, sol üstündeki üç noktayı açıp yeşil düğmeye basın. Bir kez yeterli. |

### Android

| Belirti | Çözüm |
|---|---|
| `adb devices` `unauthorized` gösteriyor | Cihazın kilidini açıp *USB hata ayıklamaya izin verilsin mi?* sorusunu **Bu bilgisayardan her zaman izin ver** ile onaylayın. |
| Mac yeniden başladıktan sonra hiçbir Android cihaz hazır değil | Mac'te `adb devices` çalıştırın. Bu komut, kendiliğinden açılmayan ADB sunucusunu başlatır. `MERCURY_ADB_DOCKER_ACCESS=true` ise bunun yerine `~/.mercury-farm/mercury up` çalıştırın. |
| `adb devices` cihazı listeliyor ama Mercury göstermiyor | Güvenilir ağda `~/.mercury-farm/config/variables.env` içinde `MERCURY_ADB_DOCKER_ACCESS=true` yapıp `~/.mercury-farm/mercury up` çalıştırın. |
| **Use**'a tıklayınca veya test başlayınca cihaz **Device was disconnected** (*Cihazın bağlantısı kesildi*) ile düşüyor | Mercury'yi v0.20.3 veya sonrasına güncelleyin. Sonra Mac'te `adb devices` çalıştırıp eski her ağ kaydı için `adb disconnect HOST:PORT` yapın. |
| Kendi makinenizden `adb connect` `failed to authenticate` veya `unauthorized` diyor | Makinenizin `~/.android/adbkey.pub` dosyasını **Settings → Keys → ADB keys** kartına ekleyin. Zaten ekliyse bir saniye sonra yeniden `adb devices` çalıştırın: v0.28.0'dan önce eklenmiş ya da pencerede onaylanmış bir anahtar ilk bağlantısında kısa süre reddedilir. |
| Ağdaki Android TV görünmüyor veya offline kalıyor | Adresi `MERCURY_ADB_NETWORK_DEVICES` içinde olmalıdır ([Android TV](./android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı)); sonra `~/.mercury-farm/mercury up` çalıştırıp TV'deki anahtar sorusunu onaylayın. Nedeni `~/.mercury-farm/mercury logs mercury-provider` çıktısındaki `Cannot connect to network device` satırında yazar; TV yeniden başladıysa `adb tcpip 5555`'i yineleyin. |
| Android cihazı ya da TV'yi elle kullanan biri klavye yerine *Input from your computer* yazısını görüyor | Mercury kendi klavyesiyle yazar ve bu klavye seçili kalır. `adb -s <seri no> shell ime reset` cihazın klavyesini geri getirir; cihaz yeniden bağlanınca Mercury yine kendininkini seçer. |
| Cihaz bir süre sonra kayboluyor | Güç destekli hub ve kısa veri kablosu kullanın; **Uyanık kal** ve **ADB yetkilendirme zaman aşımını devre dışı bırak**'ı açın ([Android cihazlar](./android-setup.md#türkçe)). |

### LG TV ve Roku

[LG TV ve Roku](./lg-roku.md#bir-şey-çalışmıyorsa) rehberindeki tabloya bakın.

### Appium

| Belirti | Çözüm |
|---|---|
| `SSL`, `CERTIFICATE_VERIFY_FAILED`, `self signed certificate`, `PKIX path building failed` | API adresi dahil `http://<MERCURY_DOMAIN>/appium` kullanın (port 80, SSL kapalı). |
| `<MERCURY_DOMAIN>:4723`'e bağlanılamıyor | 4723 yalnızca Mercury Mac'inde açıktır. `http://<MERCURY_DOMAIN>/appium` kullanın. |
| **Could not start Appium Inspector** (*Appium Inspector başlatılamadı*) ya da Inspector sekmesi oturumsuz açılıyor | `~/.mercury-farm/mercury appium`; sonra Mac'te `curl http://127.0.0.1:4723/appium/status` ve `~/.mercury-farm/appium/appium.log`. iOS'ta imzalama ekibi kayıtlı olmalıdır. |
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
| `~/.mercury-farm/current/WebDriverAgent` boş | `~/.mercury-farm/mercury ios-auto` yeniden indirir. |

Çözülmedi mi? `mercury status` çıktısı ve ilgili log satırlarıyla
[issue açın](https://github.com/erdncyz/mercury-farm/issues).
