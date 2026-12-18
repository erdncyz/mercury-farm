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

- **Live control** of USB-connected Android phones, Android TVs, iPhones, iPads
  and iOS simulators from any browser: screen, touch, keyboard, app install,
  deep links, clipboard, booking.
- **Appium without installing Appium**: an Appium Inspector tab per device and
  a managed Appium server at `http://<MERCURY_DOMAIN>/appium` for tests.
- **CI automation**: reserve and release devices over a REST API, follow runs
  on the **Builds** page, run several devices in parallel, or let AI assistants
  use devices over MCP.
- **One Mac**: Docker runs the web app and Android; the Mac runs the iOS
  provider. One command updates both.

### Quick start

On the Mac the devices are plugged into, after installing Docker Desktop and
(for iOS) the full Xcode:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up                          # web app and Android
~/.mercury-farm/mercury wda-signing                  # iOS: list signing teams
~/.mercury-farm/mercury wda-signing ABCDE12345       # iOS: save one
~/.mercury-farm/mercury ios-auto                     # iOS provider, tunnel, Appium
~/.mercury-farm/mercury status
```

Open `https://<MERCURY_DOMAIN>` (printed by `mercury up`) and log in with any
name and email. **Follow the full [Installation guide](./docs/getting-started.md)
for the prerequisites and device preparation.** Update later with
`~/.mercury-farm/mercury update` ([Update guide](./docs/update.md)).

### Guides

| Start | Devices | Testing |
|---|---|---|
| [Installation](./docs/getting-started.md) | [iOS devices](./docs/ios-setup.md) (iOS 27+ and older) | [Appium and Appium Inspector](./docs/appium-integration.md) |
| [Update and roll back](./docs/update.md) | [Android devices](./docs/android-setup.md) | [Automation API (CI)](./docs/automation-api.md) |
| [Troubleshooting](./docs/troubleshooting.md) | [Hardware and network](./docs/hardware.md) | [Parallel runs](./docs/parallel-execution.md) |
| [All documentation](./docs/index.md) | [Screen streaming](./docs/streaming.md) | [AI assistants (MCP)](./docs/mcp.md) |

### Appium at a glance

| | |
|---|---|
| Inspector | Device → **Appium Inspector** tab → **Start Inspector** |
| Appium server for tests | **`http://<MERCURY_DOMAIN>/appium`** (port 80, SSL off) |
| Do not use | `https://…/appium` (self-signed certificate) or port `4723` (only open on the Mac) |

Capabilities, desktop Inspector settings and the CI flow:
[Appium and Appium Inspector](./docs/appium-integration.md).

### Support

[Open an issue](https://github.com/erdncyz/mercury-farm/issues) with the output
of `~/.mercury-farm/mercury status`.

---

## Türkçe

### Neler sunar

- USB ile bağlı Android telefon, Android TV, iPhone, iPad ve iOS simülatörlerinin
  herhangi bir tarayıcıdan **canlı kontrolü**: ekran, dokunma, klavye, uygulama
  yükleme, deep link, pano, rezervasyon.
- **Appium kurmadan Appium**: her cihazda Appium Inspector sekmesi ve testler
  için `http://<MERCURY_DOMAIN>/appium` adresinde yönetilen Appium sunucusu.
- **CI otomasyonu**: REST API ile cihaz ayırıp bırakma, koşumları **Builds**
  sayfasında izleme, birden fazla cihazda paralel koşum veya yapay zekâ
  asistanlarının MCP ile cihaz kullanması.
- **Tek Mac**: Docker web uygulamasını ve Android'i, Mac iOS provider'ı
  çalıştırır. Tek komut ikisini birlikte günceller.

### Hızlı başlangıç

Cihazların takılı olduğu Mac'te, Docker Desktop ve (iOS için) tam Xcode
kurulduktan sonra:

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
~/.mercury-farm/mercury up                          # web uygulaması ve Android
~/.mercury-farm/mercury wda-signing                  # iOS: imzalama ekiplerini listele
~/.mercury-farm/mercury wda-signing ABCDE12345       # iOS: birini kaydet
~/.mercury-farm/mercury ios-auto                     # iOS provider, tünel, Appium
~/.mercury-farm/mercury status
```

`https://<MERCURY_DOMAIN>` adresini açın (`mercury up` yazar) ve herhangi bir ad
ve e-postayla giriş yapın. **Gereksinimler ve cihaz hazırlığı için
[Kurulum rehberinin](./docs/getting-started.md#türkçe) tamamını izleyin.**
Sonra `~/.mercury-farm/mercury update` ile güncelleyin
([Güncelleme rehberi](./docs/update.md#türkçe)).

### Rehberler

| Başlarken | Cihazlar | Test |
|---|---|---|
| [Kurulum](./docs/getting-started.md#türkçe) | [iOS cihazlar](./docs/ios-setup.md#türkçe) (iOS 27+ ve eski) | [Appium ve Appium Inspector](./docs/appium-integration.md#türkçe) |
| [Güncelleme ve geri dönüş](./docs/update.md#türkçe) | [Android cihazlar](./docs/android-setup.md#türkçe) | [Automation API (CI)](./docs/automation-api.md#türkçe) |
| [Sorun giderme](./docs/troubleshooting.md#türkçe) | [Donanım ve ağ](./docs/hardware.md#türkçe) | [Paralel koşum](./docs/parallel-execution.md) |
| [Tüm dokümantasyon](./docs/index.md#türkçe) | [Görüntü akışı](./docs/streaming.md#türkçe) | [Yapay zekâ asistanları (MCP)](./docs/mcp.md) |

### Bir bakışta Appium

| | |
|---|---|
| Inspector | Cihaz → **Appium Inspector** sekmesi → **Start Inspector** |
| Testler için Appium sunucusu | **`http://<MERCURY_DOMAIN>/appium`** (port 80, SSL kapalı) |
| Kullanmayın | `https://…/appium` (self-signed sertifika) veya `4723` portu (yalnızca Mac'te açık) |

Capability'ler, masaüstü Inspector ayarları ve CI akışı:
[Appium ve Appium Inspector](./docs/appium-integration.md#türkçe).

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
