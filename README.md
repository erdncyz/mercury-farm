<p align="center">
  <img width="820" alt="Mercury sign-in page: Every real device in your lab, one browser tab away" src="./docs/media/screen-sign-in.png" />
</p>

<h1 align="center">Mercury Device Farm</h1>

<p align="center">
  Real phones, tablets and TVs in the browser: live control, Appium, CI automation.<br/>
  Gerçek telefon, tablet ve TV'ler tarayıcıda: canlı kontrol, Appium, CI otomasyonu.
</p>

<p align="center">
  <a href="https://github.com/erdncyz/mercury-farm/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/erdncyz/mercury-farm?label=release"></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/github/license/erdncyz/mercury-farm"></a>
</p>

<p align="center">
  <a href="#english"><b>English</b></a> ·
  <a href="#türkçe"><b>Türkçe</b></a> ·
  <a href="./docs/index.md">Documentation / Dokümantasyon</a> ·
  <a href="https://mercury-farm-brand.netlify.app/#top">Website</a>
</p>

| iPhone | Android |
|---|---|
| ![An iPhone controlled from the browser](./docs/media/ios-control.gif) | ![An Android phone controlled from the browser](./docs/media/android-control.gif) |

<details>
<summary>Screenshots / Ekran görüntüleri</summary>

| | |
|---|---|
| Devices / Cihazlar<br/>![Devices page](./docs/media/screen-devices.png) | Android<br/>![Android device page](./docs/media/screen-android-control.png) |
| iPhone<br/>![iPhone device page](./docs/media/screen-ios-control.png) | Appium endpoint / Appium adresi<br/>![Appium endpoint page](./docs/media/screen-appium-endpoint.png) |
| MCP for AI agents / AI ajanları için MCP<br/>![MCP for AI agents page](./docs/media/screen-mcp.png) | Settings / Ayarlar<br/>![Settings page](./docs/media/screen-settings.png) |

</details>

---

## English

Mercury puts the real devices of your team into the browser. Phones and tablets
are plugged into one Mac, TVs join over the network, and everybody on your network
can use them: by hand, from Appium tests, from CI or through an AI assistant.

### Where to start

| You want to… | Go to |
|---|---|
| **Set up Mercury** on a Mac | [What you need](#what-you-need), then [Install in 5 steps](#install-in-5-steps) |
| **Connect a phone, tablet or TV** | [Prepare each device once](#4-prepare-each-device-once); what works with which device: [Supported devices](#supported-devices) |
| **Use a device** in the browser | [Use a device](#use-a-device) |
| **Run Appium tests**, by hand or in CI | [Automate your tests](#automate-your-tests) |
| **Let an AI assistant** use the devices | [AI assistants (MCP)](./docs/mcp.md) |
| **Manage users** or sign in with company accounts | [Who is an admin](./docs/authentication.md#who-is-an-admin), [Sign-in methods](./docs/authentication.md) |
| **Update** Mercury or go back to an older release | [Everyday commands](#everyday-commands), [Update and roll back](./docs/update.md) |
| **Solve a problem** | [Device not showing up?](#device-not-showing-up), [Troubleshooting](./docs/troubleshooting.md) |
| **Understand or change the code** | [What is in this repository](#what-is-in-this-repository), [Architecture](./docs/architecture.md), [Maintainers](./docs/maintainers.md) |

### What you get

- **Live control in any browser:** see the screen, touch, swipe and type, install
  apps, open deep links, copy and paste, read logs, and book a device while you
  work.
- **Appium without installing Appium:** one Appium server for all your tests, and
  Appium Inspector in the browser for every Android and iOS device.
- **CI and AI assistants:** reserve and release devices over a REST API, follow each
  run on the **Builds** page, use several devices in parallel, or let an AI
  assistant use them over MCP.
- **One Mac, one update:** Docker runs the web app and the Android part, the Mac
  itself runs the iOS part, and one command updates all of it.

### Supported devices

| Device | Connection | Screen | Appium |
|---|---|---|---|
| [Android phone, tablet](./docs/android-setup.md) | USB | Smooth live video | Yes |
| [Android TV](./docs/android-setup.md#step-2--prepare-an-android-tv-optional) | USB or network | Smooth live video | Yes |
| [iPhone, iPad](./docs/ios-setup.md) with iOS 27 or later | USB | Smooth live video, up to 60 fps | Yes |
| [iPhone, iPad](./docs/ios-setup.md) below iOS 27 | USB | About 15–20 fps | Yes |
| [iOS simulator](./docs/ios-setup.md#simulators-and-the-iphone-duo), including the iPhone Duo | Runs on the Mac | Live video | Yes |
| [Apple TV](./docs/apple-tv.md) (experimental) | Network | tvOS 27 or later: live video, up to 60 fps. Older: screenshots; at 4K slower than on an iPhone | Not tried yet |
| [LG TV](./docs/lg-roku.md) (experimental) | Network | About 2 pictures a second | No |
| [Roku](./docs/lg-roku.md) (experimental) | Network | About 1 picture a second, only of the app installed from Mercury | No |
| [Samsung TV](./docs/smart-tv-tizen.md) (experimental) | Network | No live screen; opens and inspects apps | No |

*Experimental* means: tried with simulators and stand-in TVs so far, not with real
ones.

Below iOS 27, iOS gives Mercury no live screen. Mercury then shows screenshots taken by
WebDriverAgent, a helper app that it installs on the device; updating the device to
iOS 27 is the real fix. Short stutters over a VPN or Wi-Fi usually come from the
network. More: [Screen streaming](./docs/streaming.md).

### What you need

| | Android only | With iPhones, iPads or Apple TVs |
|---|---|---|
| Mac | Mac mini M2 Pro or M4 Pro for 10–20 devices (recommended), M2 or M4 for up to about 10 | The same |
| Software | [Homebrew](https://brew.sh/), Docker Desktop, Android platform-tools | Also the full **Xcode** (the Command Line Tools alone are not enough) and libimobiledevice |
| Account | None | An Apple ID in Xcode to sign WebDriverAgent, Mercury's helper app on the device; a free one works for a few devices |
| Network | Wired Ethernet for the Mac, best with a fixed IP address | The same |

Mercury installs everything else itself, including Java and the Android SDK that
Appium needs. For hubs and cables see [Hardware and network](./docs/hardware.md).

Keep the Mac awake: in **System Settings → Energy** (on a MacBook **Battery → Options**),
turn on the switch that prevents automatic sleeping when the display is off. While the Mac
sleeps, nobody can reach Mercury.

### Install in 5 steps

Run the commands in Terminal **on the Mac that the devices are plugged into**. Use
`sudo` only where it is written.

#### 1. Install the prerequisites

Skip what you already have. If `brew --version` fails, install
[Homebrew](https://brew.sh/) first.

```bash
brew install --cask docker android-platform-tools
open -a Docker
```

At its first start, Docker Desktop asks you to accept its terms; you can skip the
sign-in. Wait until it says that it is running.

In Docker Desktop 4.97 or later, turn on **Settings → Advanced → Allow privileged port forwarding to external machines** and click **Apply**. Without it, nobody can open Mercury.

For iPhones, iPads and Apple TVs, also install **Xcode** from the App Store, open it once
and let it install the iOS platform. In **Xcode → Settings → Apple Accounts** (older
versions: **Accounts**) add your Apple ID, select your team and create a signing
certificate: **Manage Certificates → + → Apple Development**. Then:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept && xcodebuild -runFirstLaunch
brew install libimobiledevice
```

#### 2. Install and start Mercury

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up
```

The first start downloads the Docker image and takes a few minutes. When it is done,
`mercury up` prints `Mercury is running at https://…`. The part after `https://` is
**`<MERCURY_DOMAIN>`** in the guides (in some of them `YOUR_DOMAIN`): the Mac's IP
address on your network, for example `192.168.1.100`.

#### 3. Start the iOS part, or only Appium

For iPhones, iPads and Apple TVs, first list your signing teams:

```bash
~/.mercury-farm/mercury wda-signing
```

Save yours; write its 10-character ID in place of `TEAM_ID`:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID
```

Then install the iOS part, the tunnel for the iOS 27+ screen and Appium:

```bash
~/.mercury-farm/mercury ios-auto
```

It asks for your macOS password once, for the tunnel. Type it in the Terminal; nothing
is shown while you type.

If you have only Android devices, this one command installs the Appium server for your
tests and for the **Inspector** tab:

```bash
~/.mercury-farm/mercury appium
```

#### 4. Prepare each device once

| Device | What to do |
|---|---|
| Android | In **Settings → About phone** tap **Build number** (Samsung: **Software information → Build number**; Xiaomi/HyperOS: **OS version** or **MIUI version**) seven times, then turn on **Developer options → USB debugging**. Plug it in, run `adb devices` on the Mac and tap **Allow** on *Allow USB debugging?* (tick *Always allow*). Xiaomi/HyperOS: also turn on **Install via USB** and **USB debugging (Security settings)**. |
| Android TV | The same over USB; only the menu names differ. Menus and use without a cable: [Android TV](./docs/android-setup.md#step-2--prepare-an-android-tv-optional). |
| iPhone, iPad | Plug it in and tap **Trust**. Open **Xcode → Open Developer Tool → Device Hub** once (older versions: **Window → Devices and Simulators**); the device then shows **Settings → Privacy & Security → Developer Mode**. Turn it on and set **Auto-Lock → Never**. Your signing team must know the device: [register it once](./docs/ios-setup.md#step-3--save-the-webdriveragent-signing-team). |
| Apple TV | No cable: pair it over the network once, as in [Apple TV](./docs/apple-tv.md). |
| LG TV, Roku | No cable: add its address to the settings file `~/.mercury-farm/config/variables.env`, as in [LG TV and Roku](./docs/lg-roku.md). |
| Samsung TV | No cable: turn on its developer mode, as in [Samsung TV](./docs/smart-tv-tizen.md). |

Details: [Android devices](./docs/android-setup.md) ·
[iOS devices](./docs/ios-setup.md).

#### 5. Check and open

```bash
~/.mercury-farm/mercury status
```

Every Docker service in the list must say `Up`. With only Android devices, the line
`iOS provider LaunchAgent: not installed` is normal.

Open `https://<MERCURY_DOMAIN>` in a browser and sign in with your name and email; by
default there is no password. If the browser warns about the certificate, choose
**Advanced → Proceed** (Chrome, Firefox) or **Show Details → visit this website**
(Safari).

In a new installation, the only administrator is the user who signs in with the email
`mercury@test.com`. An administrator makes others administrators under
**Settings → Users** with **Grant admin**:
[Who is an admin](./docs/authentication.md#who-is-an-admin).

<details>
<summary><b>Remove the certificate warning permanently</b> (once per computer)</summary>

Mercury creates its certificate on the Mac, so browsers do not know it. Trust it once
and the warning is gone. `~/.mercury-farm/mercury cert` on the Mercury Mac prints these
commands with your address filled in.

macOS (Chrome, Safari, Edge), in Terminal:

```bash
curl -fsSO http://<MERCURY_DOMAIN>/mercury.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain mercury.crt
```

Windows (Chrome, Edge), in PowerShell as administrator:

```powershell
curl.exe -fsSo mercury.crt http://<MERCURY_DOMAIN>/mercury.crt; certutil -addstore -f Root mercury.crt
```

Restart the browser afterwards. Your IT team can also push `mercury.crt` to all company
computers at once. Firefox needs none of this: choose **Advanced → Proceed** on its
warning once, and it remembers your choice.

If the Mac's address changes, run `~/.mercury-farm/mercury up` on the Mac. Mercury then
takes over the new address with a new certificate, and each computer has to trust it
again.

</details>

### Use a device

You need only a browser, on the same network as the Mercury Mac or on its VPN. Open the
Mercury address of your team, for example `https://192.168.1.100`, and sign in. If the
browser warns about the certificate, continue as in [step 5](#5-check-and-open). The
interface starts in English; the sign-in page and **Settings → General** switch it to
Turkish.

1. On **Devices**, click **Use** on a device that says **Available**. Its screen opens
   and the device is yours.
2. Click, swipe and type on the screen. On the right, **Dashboard** installs apps,
   opens deep links and holds the clipboard; the other tabs are **Inspector**,
   **Files**, **Info**, **Logs** and **Advanced**. A device shows only the tabs it
   supports.
3. When you are done, click **Stop using** at the top right and confirm, so that
   others can use the device. Mercury deletes nothing on it.

After 5 minutes without a click or a key, Mercury gives the device back by itself.
**Book device** at the top keeps it yours for 15 minutes up to 24 hours.

### Automate your tests

<p align="center">
  <img width="720" alt="Appium Inspector opened from a device page" src="./docs/media/appium-inspector.gif" />
</p>

| You want to… | Do this |
|---|---|
| Look at the elements of a screen | Open the device, then **Inspector** → **Start Inspector**. Appium Inspector opens in a new browser tab; click **Stop** on the device page when you are done |
| Run Appium tests | Reserve the device first, then use the server **`http://<MERCURY_DOMAIN>/appium`**; the page **Appium endpoint** shows the address and copies it. All steps, with the capabilities: [Tests from another machine (CI)](./docs/appium-integration.md#3-tests-from-another-machine-ci) |
| Reserve devices from CI | Create an access token under **Settings → Keys** and follow the [Automation API](./docs/automation-api.md). Examples: [Ruby](./examples/automation-ruby/README.md), [Java](./examples/automation-java/README.md), [Playwright](./examples/automation-playwright/README.md) (Android only) |
| Test on several devices at once | [Parallel runs](./docs/parallel-execution.md) |
| Let an AI assistant use devices | The page **MCP for AI agents** shows how to connect yours; details in [AI assistants (MCP)](./docs/mcp.md) |

`<MERCURY_DOMAIN>` is the address in your browser without `https://`, for example
`192.168.1.100`; the examples call it `YOUR_DOMAIN`. In tests and CI write `http://`, for
Appium and for the API: test clients reject Mercury's self-signed certificate, so the
`https://…/appium` address on the **Inspector** tab does not work for them. Port `4723`
is open only on the Mac.

### Everyday commands

| Command | What it does |
|---|---|
| `~/.mercury-farm/mercury status` | Shows what is running |
| `~/.mercury-farm/mercury logs` | Follows the logs of the Docker services; <kbd>Ctrl</kbd>+<kbd>C</kbd> ends it |
| `~/.mercury-farm/mercury up` | Starts Mercury or applies changed settings |
| `~/.mercury-farm/mercury down` | Stops the Docker services and keeps the data |
| `~/.mercury-farm/mercury update` | Installs the latest release |
| `~/.mercury-farm/mercury help` | Lists all commands |

`update` brings the web app, the Android part, the iOS part and Appium to the same
release. Enter your macOS password if it asks for it, then reload open Mercury tabs.
To install an exact or an older release, see
[Update and roll back](./docs/update.md#install-or-roll-back-to-an-exact-version).

Open the settings with `open -e ~/.mercury-farm/config/variables.env`. After a change,
run `~/.mercury-farm/mercury up`, and for iOS devices also
`~/.mercury-farm/mercury ios-auto`.

### Device not showing up?

| You see | Do this |
|---|---|
| **Allow USB debugging on the device** | Unlock it and tap **Allow** on its question. No question? Unplug it and plug it in again, or revoke the USB debugging authorizations and try again. |
| An Android device is missing | Run `adb devices` on the Mac. It also starts ADB, which does not start by itself after a restart of the Mac. The device must be listed as `device`; if it is not listed, use a data cable and a powered hub. |
| On **Devices**, an iPhone shows a message instead of **Available** | Do what it says, for example unlock the device or save your signing team (step 3). All messages: [Troubleshooting](./docs/troubleshooting.md#ios). Below iOS 27, **Preparing…** for 1 to 3 minutes is normal on the first start. |
| An iPhone is missing | Unlock it, plug it in again and tap **Trust**. On the Mac, `idevice_id -l` must show its ID; if it does not, use a data cable and a powered hub. If it does, restart the iOS part with `~/.mercury-farm/mercury ios-auto`: it can miss an iPhone that was plugged in after its start. |
| Mercury does not open or shows no devices after a restart of the Mac | Start Docker Desktop; Mercury follows within a minute. If it does not, run `~/.mercury-farm/mercury up`. If Android devices are still missing, run `adb devices`. Docker Desktop starts by itself with **Settings → General → Start Docker Desktop when you sign in to your computer**. |
| Something else | Run `~/.mercury-farm/mercury status`, then see [Troubleshooting](./docs/troubleshooting.md). |

### All guides

| Start | Devices | Testing | Reference |
|---|---|---|---|
| [Installation](./docs/getting-started.md) | [Android devices](./docs/android-setup.md) | [Appium and Appium Inspector](./docs/appium-integration.md) | [Architecture](./docs/architecture.md) |
| [Sign-in methods](./docs/authentication.md) | [iOS devices](./docs/ios-setup.md) | [Automation API (CI)](./docs/automation-api.md) | [Docker services and logs](./docs/docker-logs.md) |
| [Update and roll back](./docs/update.md) | [Apple TV](./docs/apple-tv.md) | [Parallel runs](./docs/parallel-execution.md) | [Maintainers](./docs/maintainers.md) |
| [Troubleshooting](./docs/troubleshooting.md) | [LG TV and Roku](./docs/lg-roku.md) | [AI assistants (MCP)](./docs/mcp.md) | [Changelog](./CHANGELOG.md) |
| [All documentation](./docs/index.md) | [Samsung TV](./docs/smart-tv-tizen.md) | [API reference](./docs/API.md) | |
| | [Hardware and network](./docs/hardware.md) | | |
| | [Screen streaming](./docs/streaming.md) | | |
| | [ESP32 touch](./docs/esp32.md) | | |

### What is in this repository

| Path | Content |
|---|---|
| `lib/`, `bin/` | The server and the programs that talk to the devices (Node.js) |
| `ui/` | The web interface, a private git submodule |
| `vendor/` | Helper programs that Mercury puts on Android devices |
| `scripts/` | The installer, the `mercury` command and the services that run on the Mac |
| `Dockerfile`, `docker-compose-macos.yaml` | The Docker image and services |
| `docs/` | The guides |
| `examples/` | Test clients for the Automation API in Ruby, Java and JavaScript |
| `test/` | The tests |

You do not need to clone this repository to use Mercury. To build and test it, see
[Maintainers](./docs/maintainers.md).

### Security

By default, everybody who can reach Mercury can sign in with any name and email, even
with the administrator's, and the Appium server never asks for a password. Run Mercury
on a trusted company network or behind a VPN; do not expose it to the internet. To allow
only company accounts, set up LDAP or SAML: [Sign-in methods](./docs/authentication.md).

### Support

[Open an issue](https://github.com/erdncyz/mercury-farm/issues) with the output of
`~/.mercury-farm/mercury status`.

---

## Türkçe

Mercury, ekibinizin gerçek cihazlarını tarayıcıya taşır. Telefonlar ve tabletler tek
bir Mac'e takılır, TV'ler ağ üzerinden katılır; ağınızdaki herkes onları elle, Appium
testleriyle, CI'dan veya bir yapay zekâ asistanıyla kullanabilir.

Mercury'nin arayüzü İngilizce açıldığı için bu rehberde düğme, sayfa ve sekme adları
İngilizce yazılmıştır.

### Nereden başlamalı

| Yapmak istediğiniz | Bakacağınız yer |
|---|---|
| Bir Mac'e **Mercury kurmak** | [Neye ihtiyacınız var](#neye-ihtiyacınız-var), sonra [5 adımda kurulum](#5-adımda-kurulum) |
| **Telefon, tablet veya TV bağlamak** | [Her cihazı bir kez hazırlayın](#4-her-cihazı-bir-kez-hazırlayın); hangi cihazda ne çalışır: [Desteklenen cihazlar](#desteklenen-cihazlar) |
| Tarayıcıda **cihaz kullanmak** | [Cihaz kullanma](#cihaz-kullanma) |
| Elle veya CI'da **Appium testi çalıştırmak** | [Testlerinizi otomatikleştirin](#testlerinizi-otomatikleştirin) |
| Cihazları bir **yapay zekâ asistanına** kullandırmak | [Yapay zekâ asistanları (MCP)](./docs/mcp.md#türkçe) |
| **Kullanıcıları yönetmek** veya şirket hesaplarıyla giriş yapmak | [Kim admin olur](./docs/authentication.md#kim-admin-olur), [Giriş yöntemleri](./docs/authentication.md#türkçe) |
| Mercury'yi **güncellemek** veya eski bir sürüme dönmek | [Günlük komutlar](#günlük-komutlar), [Güncelleme ve geri dönüş](./docs/update.md#türkçe) |
| **Sorun çözmek** | [Cihaz görünmüyor mu?](#cihaz-görünmüyor-mu), [Sorun giderme](./docs/troubleshooting.md#türkçe) |
| **Kodu anlamak veya değiştirmek** | [Bu depoda ne nerede](#bu-depoda-ne-nerede), [Mimari](./docs/mimari.md), [Bakımcılar](./docs/maintainers.md#türkçe) |

### Neler sunar

- **Her tarayıcıdan canlı kontrol:** ekranı görün, dokunun, kaydırın ve yazın;
  uygulama yükleyin, deep link açın, kopyalayıp yapıştırın, logları okuyun ve
  çalışırken cihazı rezerve edin.
- **Appium kurmadan Appium:** bütün testleriniz için tek bir Appium sunucusu ve her
  Android ve iOS cihaz için tarayıcıda Appium Inspector.
- **CI ve yapay zekâ asistanları:** REST API ile cihaz ayırıp bırakın, her koşumu
  **Builds** sayfasında izleyin, birden fazla cihazı paralel kullanın veya bir yapay
  zekâ asistanının cihazları MCP ile kullanmasını sağlayın.
- **Tek Mac, tek güncelleme:** web uygulamasını ve Android tarafını Docker, iOS tarafını
  Mac'in kendisi çalıştırır; tek komut hepsini günceller.

### Desteklenen cihazlar

| Cihaz | Bağlantı | Ekran | Appium |
|---|---|---|---|
| [Android telefon, tablet](./docs/android-setup.md#türkçe) | USB | Akıcı canlı görüntü | Var |
| [Android TV](./docs/android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı) | USB veya ağ | Akıcı canlı görüntü | Var |
| iOS 27 ve üstü [iPhone, iPad](./docs/ios-setup.md#türkçe) | USB | Akıcı canlı görüntü, 60 fps'e kadar | Var |
| iOS 27 altı [iPhone, iPad](./docs/ios-setup.md#türkçe) | USB | Yaklaşık 15–20 fps | Var |
| [iOS simülatörü](./docs/ios-setup.md#simülatörler-ve-iphone-duo), iPhone Duo dahil | Mac'te çalışır | Canlı görüntü | Var |
| [Apple TV](./docs/apple-tv.md#türkçe) (deneysel) | Ağ | tvOS 27 ve üstü: canlı görüntü, 60 fps'e kadar. Altı: ekran görüntüleri, 4K'da iPhone'dan yavaş | Henüz denenmedi |
| [LG TV](./docs/lg-roku.md#türkçe) (deneysel) | Ağ | Saniyede yaklaşık 2 kare | Yok |
| [Roku](./docs/lg-roku.md#türkçe) (deneysel) | Ağ | Saniyede yaklaşık 1 kare, yalnızca Mercury'den yüklenen uygulamada | Yok |
| [Samsung TV](./docs/smart-tv-tizen.md#türkçe) (deneysel) | Ağ | Canlı ekran yok; uygulamaları açar ve inceler | Yok |

*Deneysel*, şimdiye kadar yalnızca simülatörler ve taklit TV'lerle denendiği, gerçek
TV'de denenmediği anlamına gelir.

iOS 27 altında iOS, Mercury'ye canlı ekran vermez. Mercury bu durumda, cihaza kurduğu
yardımcı uygulama WebDriverAgent'ın aldığı ekran görüntülerini gösterir; asıl çözüm
cihazı iOS 27'ye güncellemektir. VPN veya Wi-Fi üzerindeki kısa takılmalar genellikle
ağdan kaynaklanır. Daha fazlası: [Görüntü akışı](./docs/streaming.md#türkçe).

### Neye ihtiyacınız var

| | Yalnızca Android | iPhone, iPad veya Apple TV ile |
|---|---|---|
| Mac | 10–20 cihaz için Mac mini M2 Pro veya M4 Pro (önerilen), yaklaşık 10 cihaza kadar M2 veya M4 | Aynı |
| Yazılım | [Homebrew](https://brew.sh/), Docker Desktop, Android platform-tools | Ayrıca tam **Xcode** (yalnızca Command Line Tools yetmez) ve libimobiledevice |
| Hesap | Gerekmez | Mercury'nin cihaza kurduğu yardımcı uygulamayı (WebDriverAgent) imzalamak için Xcode'da bir Apple ID; birkaç cihaz için ücretsiz hesap yeter |
| Ağ | Mac için kablolu Ethernet, tercihen sabit IP adresiyle | Aynı |

Appium'un ihtiyaç duyduğu Java ve Android SDK dahil geri kalan her şeyi Mercury kendisi
kurar. Hub ve kablolar için: [Donanım ve ağ](./docs/hardware.md#türkçe).

Mac uyumamalıdır: **Sistem Ayarları → Enerji** bölümünde (MacBook'ta **Pil → Seçenekler**)
ekran kapalıyken otomatik uykuyu engelleyen ayarı açın. Mac uyurken Mercury'ye kimse
ulaşamaz.

### 5 adımda kurulum

Komutları **cihazların takılı olduğu Mac'te**, Terminal'de çalıştırın. `sudo`'yu
yalnızca yazılı olduğu yerde kullanın.

#### 1. Gereksinimleri kurun

Kurulu olanları atlayın. `brew --version` hata verirse önce [Homebrew](https://brew.sh/)
kurun.

```bash
brew install --cask docker android-platform-tools
open -a Docker
```

Docker Desktop ilk açılışta koşullarını kabul etmenizi ister; giriş adımını
atlayabilirsiniz. Çalıştığını yazana kadar bekleyin.

Docker Desktop 4.97 ve üstünde **Settings → Advanced → Allow privileged port forwarding to external machines** ayarını açıp **Apply**'a basın. Kapalıyken Mercury'yi kimse açamaz.

iPhone, iPad ve Apple TV için ayrıca App Store'dan **Xcode**'u kurun, bir kez açın ve iOS
platformunu kurmasına izin verin. **Xcode → Settings → Apple Accounts** (eski sürümlerde
**Accounts**) bölümüne Apple ID'nizi ekleyin, ekibinizi seçin ve bir imzalama sertifikası
oluşturun: **Manage Certificates → + → Apple Development**. Sonra:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept && xcodebuild -runFirstLaunch
brew install libimobiledevice
```

#### 2. Mercury'yi kurun ve başlatın

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up
```

İlk başlatma Docker image'ını indirir ve birkaç dakika sürer. `mercury up` işi bitince
`Mercury is running at https://…` yazar. `https://` sonrasındaki kısım, rehberlerdeki
**`<MERCURY_DOMAIN>`** (bazılarında `YOUR_DOMAIN`) değeridir: Mac'in ağınızdaki IP
adresi, örneğin `192.168.1.100`.

#### 3. iOS tarafını veya yalnızca Appium'u başlatın

iPhone, iPad ve Apple TV için önce imzalama ekiplerinizi listeleyin:

```bash
~/.mercury-farm/mercury wda-signing
```

Kendi ekibinizi kaydedin; `TEAM_ID` yerine listedeki 10 karakterlik ID'yi yazın:

```bash
~/.mercury-farm/mercury wda-signing TEAM_ID
```

Sonra iOS tarafını, iOS 27+ ekranının tünelini ve Appium'u kurun:

```bash
~/.mercury-farm/mercury ios-auto
```

Bu komut, tünel için macOS şifrenizi bir kez sorar. Terminal'e yazın; yazarken ekranda
bir şey görünmez.

Yalnızca Android cihazlarınız varsa testleriniz ve **Inspector** sekmesi için Appium
sunucusunu şu tek komut kurar:

```bash
~/.mercury-farm/mercury appium
```

#### 4. Her cihazı bir kez hazırlayın

| Cihaz | Yapılacaklar |
|---|---|
| Android | **Ayarlar → Telefon hakkında** altında **Derleme numarası**'na (Samsung: **Yazılım bilgileri → Yapım numarası**; Xiaomi/HyperOS: **OS sürümü** veya **MIUI sürümü**) yedi kez dokunun, sonra **Geliştirici seçenekleri → USB hata ayıklama**'yı açın. Cihazı takın, Mac'te `adb devices` çalıştırın ve *USB hata ayıklamaya izin verilsin mi?* sorusunda **İzin ver**'e dokunun (*Her zaman izin ver*'i işaretleyin). Xiaomi/HyperOS: ayrıca **USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik ayarları)** açık olmalı. |
| Android TV | USB ile aynısı, yalnızca menü adları farklıdır. Menüler ve kablosuz kullanım: [Android TV](./docs/android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı). |
| iPhone, iPad | Takın ve **Güven**'e dokunun. **Xcode → Open Developer Tool → Device Hub**'ı bir kez açın (eski sürümlerde **Window → Devices and Simulators**); cihazda **Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu** bundan sonra görünür. Onu açın ve **Otomatik Kilit → Asla** yapın. İmzalama ekibiniz cihazı tanımalıdır: [bir kez kaydedin](./docs/ios-setup.md#adım-3--webdriveragent-imzalama-ekibini-kaydet). |
| Apple TV | Kablo gerekmez: [Apple TV](./docs/apple-tv.md#türkçe) rehberindeki gibi ağ üzerinden bir kez eşleştirin. |
| LG TV, Roku | Kablo gerekmez: [LG TV ve Roku](./docs/lg-roku.md#türkçe) rehberindeki gibi adresini `~/.mercury-farm/config/variables.env` ayar dosyasına ekleyin. |
| Samsung TV | Kablo gerekmez: [Samsung TV](./docs/smart-tv-tizen.md#türkçe) rehberindeki gibi geliştirici modunu açın. |

Ayrıntılar: [Android cihazlar](./docs/android-setup.md#türkçe) ·
[iOS cihazlar](./docs/ios-setup.md#türkçe).

#### 5. Kontrol edin ve açın

```bash
~/.mercury-farm/mercury status
```

Listedeki bütün Docker servislerinde `Up` yazmalıdır. Yalnızca Android cihazlarınız varsa
`iOS provider LaunchAgent: not installed` satırı normaldir.

Tarayıcıda `https://<MERCURY_DOMAIN>` adresini açın, adınız ve e-postanızla giriş yapın;
varsayılan ayarda şifre yoktur. Tarayıcı sertifika uyarısı verirse Chrome'da
**Gelişmiş → … sitesine ilerle**, Firefox'ta **Gelişmiş → … sitesine devam et**, Safari'de
**Ayrıntıları Göster → web sitesine gidin** seçin.

Yeni bir kurulumda tek yönetici, `mercury@test.com` e-postasıyla giriş yapan
kullanıcıdır. Yöneticiler, **Settings → Users** altında **Grant admin** ile başkalarını da
yönetici yapabilir: [Kim admin olur](./docs/authentication.md#kim-admin-olur).

<details>
<summary><b>Sertifika uyarısını kalıcı olarak kaldırın</b> (her bilgisayarda bir kez)</summary>

Mercury, sertifikasını Mac'te kendisi üretir; bu yüzden tarayıcılar onu tanımaz. Bir kez
güvenilir olarak eklediğinizde uyarı kaybolur. Mercury Mac'inde
`~/.mercury-farm/mercury cert` bu komutları sizin adresinizle yazdırır.

macOS (Chrome, Safari, Edge), Terminal'de:

```bash
curl -fsSO http://<MERCURY_DOMAIN>/mercury.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain mercury.crt
```

Windows (Chrome, Edge), yönetici olarak açılmış PowerShell'de:

```powershell
curl.exe -fsSo mercury.crt http://<MERCURY_DOMAIN>/mercury.crt; certutil -addstore -f Root mercury.crt
```

Ardından tarayıcıyı yeniden başlatın. BT ekibiniz `mercury.crt`'yi tüm şirket
bilgisayarlarına tek seferde de dağıtabilir. Firefox'ta bunların hiçbiri gerekmez:
uyarısında bir kez **Gelişmiş → … sitesine devam et** seçin, Firefox bunu hatırlar.

Mac'in adresi değişirse Mac'te `~/.mercury-farm/mercury up` çalıştırın. Mercury yeni
adrese yeni bir sertifikayla geçer; her bilgisayarda yeniden güvenilir olarak eklemeniz
gerekir.

</details>

### Cihaz kullanma

Mercury Mac'iyle aynı ağda veya VPN'de olan bir bilgisayarda yalnızca bir tarayıcı
yeterlidir. Ekibinizin Mercury adresini, örneğin `https://192.168.1.100`, açıp giriş
yapın. Tarayıcı sertifika uyarısı verirse [5. adımdaki gibi](#5-kontrol-edin-ve-açın)
devam edin. Arayüz İngilizce açılır; giriş sayfasından veya **Settings → General**
bölümünden Türkçeye çevirebilirsiniz.

1. **Devices** sayfasında **Available** (*Uygun*) yazan bir cihazda **Use**'a tıklayın.
   Ekranı açılır ve cihaz size ayrılır.
2. Ekranda tıklayın, kaydırın, yazın. Sağdaki **Dashboard** sekmesinde uygulama yükler,
   deep link açar ve panoyu kullanırsınız; diğer sekmeler **Inspector**, **Files**,
   **Info**, **Logs** ve **Advanced**. Bir cihaz yalnızca desteklediği sekmeleri
   gösterir.
3. İşiniz bitince sağ üstteki **Stop using**'e tıklayıp onaylayın; böylece cihazı
   başkaları kullanabilir. Mercury cihazdan hiçbir şey silmez.

5 dakika boyunca tıklamaz ve tuşa basmazsanız Mercury cihazı kendiliğinden bırakır.
Üstteki **Book device**, cihazı 15 dakikadan 24 saate kadar sizde tutar.

### Testlerinizi otomatikleştirin

<p align="center">
  <img width="720" alt="Cihaz sayfasından açılan Appium Inspector" src="./docs/media/appium-inspector.gif" />
</p>

| Yapmak istediğiniz | Yapılacak |
|---|---|
| Ekrandaki öğeleri incelemek | Cihazı açın, sonra **Inspector** → **Start Inspector**. Appium Inspector yeni bir tarayıcı sekmesinde açılır; işiniz bitince cihaz sayfasında **Stop**'a tıklayın |
| Appium testi çalıştırmak | Önce cihazı ayırın, sonra **`http://<MERCURY_DOMAIN>/appium`** sunucusunu kullanın; adresi **Appium endpoint** sayfasından kopyalayabilirsiniz. Capability'lerle birlikte bütün adımlar: [Başka makineden testler (CI)](./docs/appium-integration.md#3-başka-makineden-testler-ci) |
| CI'dan cihaz ayırmak | **Settings → Keys** bölümünde bir erişim belirteci (access token) oluşturun ve [Automation API](./docs/automation-api.md#türkçe) rehberini izleyin. Örnekler: [Ruby](./examples/automation-ruby/README.md#türkçe), [Java](./examples/automation-java/README.md), [Playwright](./examples/automation-playwright/README.md) (yalnızca Android) |
| Aynı anda birden fazla cihazda test etmek | [Paralel koşum](./docs/parallel-execution.md#türkçe) |
| Yapay zekâ asistanına cihaz kullandırmak | **MCP for AI agents** sayfası asistanınızı nasıl bağlayacağınızı gösterir; ayrıntılar [Yapay zekâ asistanları (MCP)](./docs/mcp.md#türkçe) rehberinde |

`<MERCURY_DOMAIN>`, tarayıcınızdaki adresin `https://` olmadan yazılışıdır, örneğin
`192.168.1.100`; örneklerde adı `YOUR_DOMAIN`'dir. Testlerde ve CI'da hem Appium hem API
için `http://` yazın: test istemcileri Mercury'nin self-signed sertifikasını reddeder, bu
yüzden **Inspector** sekmesindeki `https://…/appium` adresi testlerde çalışmaz. `4723`
portu yalnızca Mac'te açıktır.

### Günlük komutlar

| Komut | Ne yapar |
|---|---|
| `~/.mercury-farm/mercury status` | Nelerin çalıştığını gösterir |
| `~/.mercury-farm/mercury logs` | Docker servislerinin loglarını izler; <kbd>Ctrl</kbd>+<kbd>C</kbd> ile biter |
| `~/.mercury-farm/mercury up` | Mercury'yi başlatır veya değişen ayarları uygular |
| `~/.mercury-farm/mercury down` | Docker servislerini durdurur, verileri saklar |
| `~/.mercury-farm/mercury update` | En son sürümü kurar |
| `~/.mercury-farm/mercury help` | Bütün komutları listeler |

`update` komutu web uygulamasını, Android tarafını, iOS tarafını ve Appium'u aynı sürüme
getirir. macOS şifrenizi sorarsa girin, sonra açık Mercury sekmelerini yenileyin.
Belirli veya daha eski bir sürüm için:
[Güncelleme ve geri dönüş](./docs/update.md#belirli-bir-sürümü-kur-veya-geri-dön).

Ayarları `open -e ~/.mercury-farm/config/variables.env` ile açın. Değiştirdikten sonra
`~/.mercury-farm/mercury up`, iOS cihazlar için ayrıca `~/.mercury-farm/mercury ios-auto`
çalıştırın.

### Cihaz görünmüyor mu?

| Gördüğünüz | Yapılacak |
|---|---|
| **Allow USB debugging on the device** (*Cihazda USB hata ayıklamaya izin verin*) | Kilidini açıp ekranındaki soruda **İzin ver**'e dokunun. Soru gelmiyorsa çıkarıp yeniden takın veya USB hata ayıklama yetkilerini iptal edip tekrar deneyin. |
| Android cihaz listede yok | Mac'te `adb devices` çalıştırın. Bu komut, Mac yeniden başladıktan sonra kendiliğinden açılmayan ADB'yi de başlatır. Cihaz `device` olarak listelenmelidir; listede yoksa veri kablosu ve güç destekli hub kullanın. |
| **Devices** sayfasında bir iPhone, **Available** (*Uygun*) yerine bir mesaj gösteriyor | Mesajın dediğini yapın; örneğin cihazın kilidini açın veya imzalama ekibinizi kaydedin (3. adım). Bütün mesajlar: [Sorun giderme](./docs/troubleshooting.md#ios-1). iOS 27 altında ilk açılışta 1–3 dakika **Preparing…** (*Hazırlanıyor…*) görmek normaldir. |
| iPhone listede yok | Kilidini açın, çıkarıp yeniden takın ve **Güven**'e dokunun. Mac'te `idevice_id -l` cihazın ID'sini göstermelidir; göstermiyorsa veri kablosu ve güç destekli hub kullanın. Gösteriyorsa iOS tarafını `~/.mercury-farm/mercury ios-auto` ile yeniden başlatın: başladıktan sonra takılan bir iPhone'u atlayabilir. |
| Mac yeniden başladıktan sonra Mercury açılmıyor veya cihaz göstermiyor | Docker Desktop'ı başlatın; Mercury bir dakika içinde kendiliğinden gelir. Gelmezse `~/.mercury-farm/mercury up` çalıştırın. Android cihazlar hâlâ görünmüyorsa `adb devices` çalıştırın. Docker Desktop, **Settings → General → Start Docker Desktop when you sign in to your computer** ayarıyla kendiliğinden başlar. |
| Başka bir sorun | `~/.mercury-farm/mercury status` çalıştırın, sonra [Sorun giderme](./docs/troubleshooting.md#türkçe) rehberine bakın. |

### Tüm rehberler

| Başlarken | Cihazlar | Test | Referans |
|---|---|---|---|
| [Kurulum](./docs/getting-started.md#türkçe) | [Android cihazlar](./docs/android-setup.md#türkçe) | [Appium ve Appium Inspector](./docs/appium-integration.md#türkçe) | [Mimari](./docs/mimari.md) |
| [Giriş yöntemleri](./docs/authentication.md#türkçe) | [iOS cihazlar](./docs/ios-setup.md#türkçe) | [Automation API (CI)](./docs/automation-api.md#türkçe) | [Docker servisleri ve loglar](./docs/docker-logs.md#türkçe) |
| [Güncelleme ve geri dönüş](./docs/update.md#türkçe) | [Apple TV](./docs/apple-tv.md#türkçe) | [Paralel koşum](./docs/parallel-execution.md#türkçe) | [Bakımcılar](./docs/maintainers.md#türkçe) |
| [Sorun giderme](./docs/troubleshooting.md#türkçe) | [LG TV ve Roku](./docs/lg-roku.md#türkçe) | [Yapay zekâ asistanları (MCP)](./docs/mcp.md#türkçe) | [Değişiklik günlüğü](./CHANGELOG.md) |
| [Tüm dokümantasyon](./docs/index.md#türkçe) | [Samsung TV](./docs/smart-tv-tizen.md#türkçe) | [API referansı](./docs/API.md#türkçe) | |
| | [Donanım ve ağ](./docs/hardware.md#türkçe) | | |
| | [Görüntü akışı](./docs/streaming.md#türkçe) | | |
| | [ESP32 dokunma](./docs/esp32.md#türkçe) | | |

### Bu depoda ne nerede

| Yol | İçerik |
|---|---|
| `lib/`, `bin/` | Sunucu ve cihazlarla konuşan programlar (Node.js) |
| `ui/` | Web arayüzü; özel (private) bir git submodule |
| `vendor/` | Mercury'nin Android cihazlara koyduğu yardımcı programlar |
| `scripts/` | Kurulum betiği, `mercury` komutu ve Mac'te çalışan servisler |
| `Dockerfile`, `docker-compose-macos.yaml` | Docker image'ı ve servisleri |
| `docs/` | Rehberler |
| `examples/` | Automation API için Ruby, Java ve JavaScript test istemcileri |
| `test/` | Testler |

Mercury'yi kullanmak için depoyu klonlamanız gerekmez. Derlemek ve test etmek için:
[Bakımcılar](./docs/maintainers.md#türkçe).

### Güvenlik

Varsayılan ayarda Mercury'ye ulaşabilen herkes herhangi bir ad ve e-postayla, yöneticinin
e-postasıyla bile giriş yapabilir; Appium sunucusu da hiçbir zaman şifre sormaz.
Mercury'yi güvenilir bir şirket ağında veya VPN arkasında çalıştırın, internete açmayın.
Girişi şirket hesaplarıyla sınırlamak için LDAP veya SAML kurun:
[Giriş yöntemleri](./docs/authentication.md#türkçe).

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

Third-party parts keep their own licenses. Among them are WebDriverAgent in the
release bundle ([BSD 3-Clause](https://opensource.org/license/bsd-3-clause)) and
the protocol files of Meta idb
([MIT](./lib/units/ios-device/plugins/native/idb.LICENSE)).
