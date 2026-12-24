<p align="center">
  <img width="720" alt="Mercury Device Farm" src="https://github.com/user-attachments/assets/4a0ada3e-a56f-40c3-93e1-37306cbb1e41" />
</p>

<h1 align="center">Mercury Device Farm</h1>

<p align="center">
  Real Android and iOS devices in the browser: live control, Appium, CI automation.<br/>
  Gerçek Android ve iOS cihazlar tarayıcıda: canlı kontrol, Appium, CI otomasyonu.
</p>

<p align="center">
  <a href="https://github.com/erdncyz/mercury-farm/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/erdncyz/mercury-farm?label=release"></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/github/license/erdncyz/mercury-farm"></a>
</p>

<p align="center">
  <a href="#english">English</a> ·
  <a href="#türkçe">Türkçe</a> ·
  <a href="./docs/index.md">Documentation / Dokümantasyon</a> ·
  <a href="https://mercury-farm-brand.netlify.app/#top">Website</a> ·
  <a href="https://www.youtube.com/watch?v=ZHmtFVSZbqM">Demo video</a>
</p>

| iOS | Android | Appium Inspector |
|---|---|---|
| ![iOS device in Mercury](docs/media/ios-control.gif) | ![Android device in Mercury](docs/media/android-control.gif) | ![Appium Inspector in Mercury](docs/media/appium-inspector.gif) |

<details>
<summary>Screenshots</summary>

| | |
|---|---|
| Login | ![Login](https://github.com/user-attachments/assets/e4f7de0b-0cc7-40fa-9da5-a747b899bc11) |
| Devices | ![Devices](https://github.com/user-attachments/assets/c3350673-3c2d-4643-a3be-e99c221b968f) |
| Android control | ![Android control](https://github.com/user-attachments/assets/0bcef877-8562-4bb2-aecc-c551098591cf) |
| iOS control | ![iOS control](https://github.com/user-attachments/assets/71f660c3-7d50-4d08-b3b1-2b7768aa0c80) |
| Settings | ![Settings](https://github.com/user-attachments/assets/6ff69427-306e-4b6d-8862-c26a35ba3076) |

</details>

---

## English

### What you get

- **Live control** from any browser of Android phones, iPhones and iPads over
  USB, Android TVs over USB or the network, Apple TVs, LG TVs and Rokus over
  the network (experimental) and iOS simulators: screen, touch or remote keys,
  keyboard, app install, deep links, clipboard, booking.
- **Appium without installing Appium**: an Appium Inspector tab per device and
  a managed Appium server at `http://<MERCURY_DOMAIN>/appium` for tests, for
  both iOS and Android.
- **CI automation**: reserve and release devices over a REST API, follow runs
  on the **Builds** page, run several devices in parallel, or let AI assistants
  use devices over MCP.
- **One Mac**: Docker runs the web app and Android; the Mac runs the iOS
  provider. One command updates everything.

### What you need

| | Android only | With iPhones/iPads |
|---|---|---|
| Mac | Mac mini M2/M4 for up to about 10 devices, M2 Pro/M4 Pro for 10–20 | Same |
| Software | Docker Desktop, Android platform-tools | Also the full **Xcode** (not only Command Line Tools) |
| Account | — | An Apple ID in Xcode to sign WebDriverAgent (a free one works for a few devices) |
| Network | Wired Ethernet for the Mac | Same |

Mercury installs everything else itself, including Java and the Android SDK
that Appium needs. See [Hardware and network](./docs/hardware.md) for hubs and
cables.

### Install in 5 steps

**1. Install the prerequisites** (skip what you already have):

```bash
brew install --cask docker android-platform-tools
open -a Docker      # wait until Docker Desktop says it is running
```

In Docker Desktop 4.97 or later, turn on **Settings → Advanced → Allow privileged port forwarding to external machines** and click **Apply**. Without it, nobody can open Mercury.

For iPhones/iPads, also install **Xcode** from the App Store, open it once, and
add your Apple ID in **Xcode → Settings → Accounts**. Then:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept && xcodebuild -runFirstLaunch
brew install libimobiledevice usbmuxd
```

**2. Install and start Mercury:**

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up
```

`mercury up` ends with `Mercury is running at https://…`. That address is
**`<MERCURY_DOMAIN>`** in every guide: the Mac's IP on your network, for example
`192.168.1.100`.

**3. Only for iPhones/iPads, start the iOS services:**

```bash
~/.mercury-farm/mercury wda-signing              # lists your signing teams
~/.mercury-farm/mercury wda-signing ABCDE12345   # save the team ID shown above
~/.mercury-farm/mercury ios-auto                 # iOS provider, tunnel, Appium
```

`ios-auto` asks for your macOS password (`sudo`) once, to install the tunnel
for the iOS 27+ screen. Type it in the Terminal; nothing is shown while you type.

**4. Prepare each device once:**

| Device | What to do on the device |
|---|---|
| Android | Turn on **Developer options → USB debugging**, plug it in and tap **Allow** on *Allow USB debugging?* (tick *Always allow*). Xiaomi/HyperOS: also turn on **Install via USB** and **USB debugging (Security settings)**. |
| iPhone/iPad | Tap **Trust**, turn on **Settings → Privacy & Security → Developer Mode**, set **Auto-Lock → Never**. |
| Apple TV | No cable: pair it over the network once, as in [Apple TV](./docs/apple-tv.md) (experimental). |
| Samsung TV | No cable and no live screen: turn on its developer mode, as in [Samsung TV](./docs/smart-tv-tizen.md) (experimental). |
| LG TV, Roku | No cable: add its address to Mercury's settings, as in [LG TV and Roku](./docs/lg-roku.md) (experimental). |

Details: [Android devices](./docs/android-setup.md) ·
[iOS devices](./docs/ios-setup.md) ·
[Apple TV](./docs/apple-tv.md).

**5. Check and open:**

```bash
~/.mercury-farm/mercury status
```

Open `https://<MERCURY_DOMAIN>` in a browser and log in with your name and
email; there is no password. If the browser warns about the certificate, choose
**Advanced → Proceed** (Chrome) or **Show Details → visit this website**
(Safari).

**Remove the certificate warning for good (once per computer).** Mercury
creates its certificate on the Mac, so browsers do not know it. Trust it once
and the warning is gone; `~/.mercury-farm/mercury cert` on the Mercury Mac
prints these commands with your address filled in:

```bash
# macOS (Chrome, Safari, Edge), in Terminal:
curl -fsSO http://<MERCURY_DOMAIN>/mercury.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain mercury.crt
```

```powershell
# Windows (Chrome, Edge), in PowerShell as administrator:
curl.exe -fsSo mercury.crt http://<MERCURY_DOMAIN>/mercury.crt; certutil -addstore -f Root mercury.crt
```

Firefox has its own list: download `http://<MERCURY_DOMAIN>/mercury.crt`, then
**Settings → Privacy & Security → View Certificates → Authorities → Import**.
Restart the browser afterwards. Your IT team can also push `mercury.crt` to all
company computers at once.

### Use a device

1. On **Devices**, click **Use** on a free device. The screen opens and the
   device is reserved for you.
2. Click, swipe and type on the screen. On the right: buttons, app upload, deep
   links, clipboard, **Info** and **Appium Inspector**.
3. When you are done, click the red **✕** above the screen and confirm, so
   others can use it. Mercury does not delete anything on the device.

### How fast is the screen?

| Device | Screen |
|---|---|
| Android | Smooth live video |
| iPhone/iPad with **iOS 27 or later** | Smooth live video, up to 60 fps |
| iPhone/iPad **below iOS 27** | About 15–20 fps |
| Apple TV with **tvOS 27 or later** | Live video, up to 60 fps |
| Apple TV **below tvOS 27** | Screenshots, slower than an iPhone at 4K |
| LG TV | About 2 pictures a second |
| Roku | About 1 picture a second, only of the app installed from Mercury |

Below iOS 27, iOS offers no live screen to Mercury, so it takes screenshots
through WebDriverAgent; updating the device to iOS 27 is the real fix. Over a
VPN or Wi-Fi, short stutters come from the network, not from Mercury.

### Device not showing up?

| You see | Do this |
|---|---|
| **Allow USB debugging on the device** | Unlock it and tap **Allow** on its question. No prompt: unplug, replug, or revoke USB debugging authorizations and try again. |
| Android device missing | Use a data cable and a powered hub; run `adb devices`. |
| iPhone stays **Preparing** | Save a signing team (step 3) and keep the device unlocked. |
| iPhone missing | Tap **Trust** again and turn on Developer Mode; run `xcrun devicectl list devices`. |
| Anything else | `~/.mercury-farm/mercury status`, then [Troubleshooting](./docs/troubleshooting.md). |

### Appium at a glance

| | |
|---|---|
| Inspector | Device → **Appium Inspector** tab → **Start Inspector** |
| Appium server for tests | **`http://<MERCURY_DOMAIN>/appium`** (port 80, SSL off) |
| Do not use | `https://…/appium` (self-signed certificate) or port `4723` (only open on the Mac) |

Capabilities, desktop Inspector settings and the CI flow:
[Appium and Appium Inspector](./docs/appium-integration.md).

### Update

```bash
~/.mercury-farm/mercury update
```

This updates the web app, Android, the iOS provider and Appium together. If
`sudo` asks for your macOS password, enter it. Then run
`~/.mercury-farm/mercury status` and reload open Mercury tabs. See
[Update and roll back](./docs/update.md).

### Guides

| Start | Devices | Testing |
|---|---|---|
| [Installation](./docs/getting-started.md) | [iOS devices](./docs/ios-setup.md) (iOS 27+ and older) | [Appium and Appium Inspector](./docs/appium-integration.md) |
| [Update and roll back](./docs/update.md) | [Android devices](./docs/android-setup.md) | [Automation API (CI)](./docs/automation-api.md) |
| [Troubleshooting](./docs/troubleshooting.md) | [Hardware and network](./docs/hardware.md) | [Parallel runs](./docs/parallel-execution.md) |
| [All documentation](./docs/index.md) | [Apple TV](./docs/apple-tv.md) (experimental) | [AI assistants (MCP)](./docs/mcp.md) |
| | [Samsung TV](./docs/smart-tv-tizen.md) (experimental) | |
| | [LG TV and Roku](./docs/lg-roku.md) (experimental) | |
| | [Screen streaming](./docs/streaming.md) | |

### Security

Log in asks only for a name and email, and the Appium server has no password.
Run Mercury on a trusted company network or behind a VPN; do not expose it to
the internet.

### Support

[Open an issue](https://github.com/erdncyz/mercury-farm/issues) with the output
of `~/.mercury-farm/mercury status`.

---

## Türkçe

### Neler sunar

- USB ile bağlı Android telefon, iPhone ve iPad'lerin, USB veya ağ üzerinden
  Android TV'lerin, ağ üzerinden Apple TV, LG TV ve Roku'ların (deneysel) ve
  iOS simülatörlerinin herhangi bir tarayıcıdan **canlı kontrolü**: ekran,
  dokunma veya kumanda tuşları, klavye, uygulama yükleme, deep link, pano,
  rezervasyon.
- **Appium kurmadan Appium**: her cihazda Appium Inspector sekmesi ve testler
  için `http://<MERCURY_DOMAIN>/appium` adresinde yönetilen Appium sunucusu;
  iOS ve Android için.
- **CI otomasyonu**: REST API ile cihaz ayırıp bırakma, koşumları **Builds**
  sayfasında izleme, birden fazla cihazda paralel koşum veya yapay zekâ
  asistanlarının MCP ile cihaz kullanması.
- **Tek Mac**: Docker web uygulamasını ve Android'i, Mac iOS provider'ı
  çalıştırır. Tek komut hepsini günceller.

### Neye ihtiyacınız var

| | Yalnızca Android | iPhone/iPad ile |
|---|---|---|
| Mac | Yaklaşık 10 cihaza kadar Mac mini M2/M4, 10–20 cihaz için M2 Pro/M4 Pro | Aynı |
| Yazılım | Docker Desktop, Android platform-tools | Ayrıca tam **Xcode** (yalnızca Command Line Tools yetmez) |
| Hesap | — | WebDriverAgent'ı imzalamak için Xcode'da bir Apple ID (birkaç cihaz için ücretsiz hesap yeter) |
| Ağ | Mac için kablolu Ethernet | Aynı |

Appium'un ihtiyaç duyduğu Java ve Android SDK dahil geri kalan her şeyi
Mercury kendisi kurar. Hub ve kablolar için
[Donanım ve ağ](./docs/hardware.md#türkçe) rehberine bakın.

### 5 adımda kurulum

**1. Gereksinimleri kurun** (kurulu olanları atlayın):

```bash
brew install --cask docker android-platform-tools
open -a Docker      # Docker Desktop çalışıyor diyene kadar bekleyin
```

Docker Desktop 4.97 ve üstünde **Settings → Advanced → Allow privileged port forwarding to external machines** ayarını açıp **Apply**'a basın. Kapalıyken Mercury'yi kimse açamaz.

iPhone/iPad için ayrıca App Store'dan **Xcode**'u kurun, bir kez açın ve
**Xcode → Settings → Accounts** bölümüne Apple ID'nizi ekleyin. Sonra:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept && xcodebuild -runFirstLaunch
brew install libimobiledevice usbmuxd
```

**2. Mercury'yi kurun ve başlatın:**

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up
```

`mercury up` sonunda `Mercury is running at https://…` yazar. Bu adres, tüm
rehberlerdeki **`<MERCURY_DOMAIN>`** değeridir: Mac'in ağdaki IP adresi, örneğin
`192.168.1.100`.

**3. Yalnızca iPhone/iPad için iOS servislerini başlatın:**

```bash
~/.mercury-farm/mercury wda-signing              # imzalama ekiplerinizi listeler
~/.mercury-farm/mercury wda-signing ABCDE12345   # yukarıda görünen ekip ID'sini kaydeder
~/.mercury-farm/mercury ios-auto                 # iOS provider, tünel, Appium
```

`ios-auto`, iOS 27+ ekranı için tüneli kurmak üzere macOS şifrenizi (`sudo`)
bir kez sorar. Terminal'e yazın; yazarken ekranda bir şey görünmez.

**4. Her cihazı bir kez hazırlayın:**

| Cihaz | Cihazda yapılacaklar |
|---|---|
| Android | **Geliştirici seçenekleri → USB hata ayıklama**'yı açın, takın ve *USB hata ayıklamaya izin verilsin mi?* sorusunda **İzin ver**'e dokunun (*Her zaman izin ver*'i işaretleyin). Xiaomi/HyperOS: ayrıca **USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik ayarları)** açık olmalı. |
| iPhone/iPad | **Güven**'e dokunun, **Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu**'nu açın, **Otomatik Kilit → Asla** yapın. |
| Apple TV | Kablo gerekmez: [Apple TV](./docs/apple-tv.md#türkçe) (deneysel) rehberindeki gibi ağ üzerinden bir kez eşleştirin. |
| Samsung TV | Kablo gerekmez, canlı ekran yoktur: [Samsung TV](./docs/smart-tv-tizen.md#türkçe) (deneysel) rehberindeki gibi geliştirici modunu açın. |
| LG TV, Roku | Kablo gerekmez: [LG TV ve Roku](./docs/lg-roku.md#türkçe) (deneysel) rehberindeki gibi adresini Mercury'nin ayarlarına ekleyin. |

Ayrıntılar: [Android cihazlar](./docs/android-setup.md#türkçe) ·
[iOS cihazlar](./docs/ios-setup.md#türkçe) ·
[Apple TV](./docs/apple-tv.md#türkçe).

**5. Kontrol edin ve açın:**

```bash
~/.mercury-farm/mercury status
```

Tarayıcıda `https://<MERCURY_DOMAIN>` adresini açın ve adınız ile e-postanızla
giriş yapın; şifre yoktur. Tarayıcı sertifika uyarısı verirse **Gelişmiş →
Devam et** (Chrome) veya **Ayrıntıları Göster → bu web sitesini ziyaret et**
(Safari) seçin.

**Sertifika uyarısını kalıcı olarak kaldırın (her bilgisayarda bir kez).**
Mercury sertifikasını Mac'te kendisi üretir, bu yüzden tarayıcılar onu tanımaz.
Bir kez güvenilir olarak eklediğinizde uyarı kaybolur. Mercury Mac'inde
`~/.mercury-farm/mercury cert` bu komutları sizin adresinizle yazdırır:

```bash
# macOS (Chrome, Safari, Edge), Terminal'de:
curl -fsSO http://<MERCURY_DOMAIN>/mercury.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain mercury.crt
```

```powershell
# Windows (Chrome, Edge), yönetici olarak açılmış PowerShell'de:
curl.exe -fsSo mercury.crt http://<MERCURY_DOMAIN>/mercury.crt; certutil -addstore -f Root mercury.crt
```

Firefox'un kendi listesi vardır: `http://<MERCURY_DOMAIN>/mercury.crt`
adresinden indirip **Ayarlar → Gizlilik ve Güvenlik → Sertifikaları Görüntüle →
Yetkililer → İçe Aktar** yolunu izleyin. Ardından tarayıcıyı yeniden başlatın.
BT ekibiniz `mercury.crt`'yi tüm şirket bilgisayarlarına tek seferde de
dağıtabilir.

### Cihaz kullanma

1. **Devices** sayfasında boştaki bir cihazda **Use**'a tıklayın. Ekran açılır ve
   cihaz size ayrılır.
2. Ekranda tıklayın, kaydırın, yazın. Sağda: tuşlar, uygulama yükleme, deep
   link, pano, **Info** ve **Appium Inspector**.
3. İşiniz bitince ekranın üstündeki kırmızı **✕**'e tıklayıp onaylayın; böylece
   başkaları da kullanabilir. Mercury cihazda hiçbir şeyi silmez.

### Ekran ne kadar hızlı?

| Cihaz | Ekran |
|---|---|
| Android | Akıcı canlı görüntü |
| **iOS 27 ve üstü** iPhone/iPad | Akıcı canlı görüntü, 60 fps'e kadar |
| **iOS 27 altı** iPhone/iPad | Yaklaşık 15–20 fps |
| **tvOS 27 ve üstü** Apple TV | Canlı görüntü, 60 fps'e kadar |
| **tvOS 27 altı** Apple TV | Ekran görüntüleri, 4K'da iPhone'dan yavaş |
| LG TV | Saniyede yaklaşık 2 kare |
| Roku | Saniyede yaklaşık 1 kare, yalnızca Mercury'den yüklenen uygulamada |

iOS 27 altında iOS, Mercury'ye canlı ekran vermez; bu yüzden ekran
WebDriverAgent üzerinden ekran görüntüsü alınarak gösterilir. Asıl çözüm cihazı
iOS 27'ye güncellemektir. VPN veya Wi-Fi üzerinden görülen kısa takılmalar
Mercury'den değil ağdan kaynaklanır.

### Cihaz görünmüyor mu?

| Gördüğünüz | Yapılacak |
|---|---|
| **Cihazda USB hata ayıklamaya izin verin** | Kilidini açıp ekranındaki soruda **İzin ver**'e dokunun. Soru gelmiyorsa çıkarıp yeniden takın veya USB hata ayıklama yetkilerini iptal edip tekrar deneyin. |
| Android cihaz yok | Veri kablosu ve güç destekli hub kullanın; `adb devices` çalıştırın. |
| iPhone **Preparing**'de kalıyor | İmzalama ekibini kaydedin (3. adım) ve cihazın kilidini açık tutun. |
| iPhone yok | Yeniden **Güven**'e dokunun ve Geliştirici Modu'nu açın; `xcrun devicectl list devices` çalıştırın. |
| Diğer her şey | `~/.mercury-farm/mercury status`, sonra [Sorun giderme](./docs/troubleshooting.md#türkçe). |

### Bir bakışta Appium

| | |
|---|---|
| Inspector | Cihaz → **Appium Inspector** sekmesi → **Start Inspector** |
| Testler için Appium sunucusu | **`http://<MERCURY_DOMAIN>/appium`** (port 80, SSL kapalı) |
| Kullanmayın | `https://…/appium` (self-signed sertifika) veya `4723` portu (yalnızca Mac'te açık) |

Capability'ler, masaüstü Inspector ayarları ve CI akışı:
[Appium ve Appium Inspector](./docs/appium-integration.md#türkçe).

### Güncelleme

```bash
~/.mercury-farm/mercury update
```

Web uygulamasını, Android'i, iOS provider'ı ve Appium'u birlikte günceller.
`sudo` macOS şifrenizi sorarsa girin. Sonra `~/.mercury-farm/mercury status`
çalıştırın ve açık Mercury sekmelerini yenileyin. Bkz.
[Güncelleme ve geri dönüş](./docs/update.md#türkçe).

### Rehberler

| Başlarken | Cihazlar | Test |
|---|---|---|
| [Kurulum](./docs/getting-started.md#türkçe) | [iOS cihazlar](./docs/ios-setup.md#türkçe) (iOS 27+ ve eski) | [Appium ve Appium Inspector](./docs/appium-integration.md#türkçe) |
| [Güncelleme ve geri dönüş](./docs/update.md#türkçe) | [Android cihazlar](./docs/android-setup.md#türkçe) | [Automation API (CI)](./docs/automation-api.md#türkçe) |
| [Sorun giderme](./docs/troubleshooting.md#türkçe) | [Donanım ve ağ](./docs/hardware.md#türkçe) | [Paralel koşum](./docs/parallel-execution.md#türkçe) |
| [Tüm dokümantasyon](./docs/index.md#türkçe) | [Apple TV](./docs/apple-tv.md#türkçe) (deneysel) | [Yapay zekâ asistanları (MCP)](./docs/mcp.md#türkçe) |
| | [Samsung TV](./docs/smart-tv-tizen.md#türkçe) (deneysel) | |
| | [LG TV ve Roku](./docs/lg-roku.md#türkçe) (deneysel) | |
| | [Görüntü akışı](./docs/streaming.md#türkçe) | |

### Güvenlik

Giriş yalnızca ad ve e-posta ister, Appium sunucusunda da şifre yoktur.
Mercury'yi güvenilir bir şirket ağında veya VPN arkasında çalıştırın; internete
açmayın.

### Destek

`~/.mercury-farm/mercury status` çıktısıyla
[issue açın](https://github.com/erdncyz/mercury-farm/issues).

---

## License

Copyright 2026 Erdinc Yilmaz

The backend and CLI in this repository are licensed under the Apache License,
Version 2.0 (below). The web UI (`ui/`) is **proprietary** and is maintained in
a separate **private** repository, referenced here as a git submodule. Its
source is **not** publicly available and access requires authorization. Public
users should run Mercury via the prebuilt Docker image. All rights to the UI are
reserved.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

BSD 3-Clause: https://opensource.org/license/bsd-3-clause
