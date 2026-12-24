# Mercury Documentation

[English](#english) · [Türkçe](#türkçe) · [README](../README.md)

---

## English

### Get started

| Guide | What is inside |
|---|---|
| [Installation](./getting-started.md) | Prerequisites, install, start, verify, log in, `mercury` commands |
| [Sign-in methods](./authentication.md) | Mock login, your company LDAP directory or SAML single sign-on, `mercury auth` |
| [Update and roll back](./update.md) | Update to the latest release, what it changes, install an exact version |
| [Troubleshooting](./troubleshooting.md) | Error messages and fixes for Docker, iOS, Apple TV, Android, Appium and updates |

### Devices

| Guide | What is inside |
|---|---|
| [iOS devices](./ios-setup.md) | iOS 27+ vs. older devices, device preparation, WDA signing, tunnel, simulators, app install |
| [Apple TV](./apple-tv.md) | Pairing over the network, tvOS 27+ and older, remote and typing (experimental) |
| [Android devices](./android-setup.md) | USB debugging, Android TV over USB or the network, ADB from your own computer, port forwarding, Android SDK for Appium |
| [Hardware and network](./hardware.md) | Mac models, USB hubs, cables, network |
| [Screen streaming](./streaming.md) | How each device streams, quality settings, WebRTC ports |
| [Samsung TV](./smart-tv-tizen.md) | Opening, inspecting and installing apps over the network, no live screen (experimental) |
| [LG TV and Roku](./lg-roku.md) | Picture, remote, typing and apps over the network, developer mode for installing (experimental) |
| [ESP32 touch](./esp32.md) | Optional ESP32 HID touch for iPhones and iPads below iOS 27 (no effect since v0.20.0) |

### Testing and automation

| Guide | What is inside |
|---|---|
| [Appium and Appium Inspector](./appium-integration.md) | Mercury's Appium server URL, Inspector in the browser, capabilities, CI flow |
| [Automation API](./automation-api.md) | Reserve and release devices, Builds page, Ruby/Java/Playwright/Python examples |
| [Parallel runs](./parallel-execution.md) | Several devices at once, worker strategy, CI matrix |
| [AI assistants (MCP)](./mcp.md) | Let Copilot, Claude or Cursor reserve and use devices |
| [API reference](./API.md) | Authentication, endpoints, Swagger |

### Reference

| Guide | What is inside |
|---|---|
| [Architecture](./architecture.md) | Components and data flow |
| [Docker services and logs](./docker-logs.md) | What each container does, which log to read, the **Logs** page |
| [Maintainers](./maintainers.md) | Build from source, running the tests, WebDriverAgent, publishing releases |
| [Changelog](../CHANGELOG.md) | Changes in every release |

---

## Türkçe

### Başlarken

| Rehber | İçerik |
|---|---|
| [Kurulum](./getting-started.md#türkçe) | Gereksinimler, kurulum, başlatma, doğrulama, giriş, `mercury` komutları |
| [Giriş yöntemleri](./authentication.md#türkçe) | Mock giriş, şirketinizin LDAP dizini veya SAML ile tek oturum açma, `mercury auth` |
| [Güncelleme ve geri dönüş](./update.md#türkçe) | En son sürüme güncelleme, neleri değiştirdiği, belirli sürümü kurma |
| [Sorun giderme](./troubleshooting.md#türkçe) | Docker, iOS, Apple TV, Android, Appium ve güncelleme hataları ve çözümleri |

### Cihazlar

| Rehber | İçerik |
|---|---|
| [iOS cihazlar](./ios-setup.md#türkçe) | iOS 27+ ve eski cihazlar, cihaz hazırlığı, WDA imzalama, tünel, simülatörler, uygulama yükleme |
| [Apple TV](./apple-tv.md#türkçe) | Ağ üzerinden eşleştirme, tvOS 27+ ve eski sürümler, kumanda ve yazma (deneysel) |
| [Android cihazlar](./android-setup.md#türkçe) | USB hata ayıklama, USB veya ağ üzerinden Android TV, kendi bilgisayarınızdan ADB, port yönlendirme, Appium için Android SDK |
| [Donanım ve ağ](./hardware.md#türkçe) | Mac modelleri, USB hub'lar, kablolar, ağ |
| [Görüntü akışı](./streaming.md#türkçe) | Cihazların yayın yöntemi, kalite ayarları, WebRTC portları |
| [Samsung TV](./smart-tv-tizen.md#türkçe) | Ağ üzerinden uygulama açma, inceleme ve yükleme, canlı ekran yok (deneysel) |
| [LG TV ve Roku](./lg-roku.md#türkçe) | Ağ üzerinden görüntü, kumanda, yazma ve uygulamalar, yükleme için geliştirici modu (deneysel) |
| [ESP32 dokunma](./esp32.md#türkçe) | iOS 27 altı iPhone ve iPad'ler için isteğe bağlı ESP32 HID dokunma (v0.20.0'dan beri etkisiz) |

### Test ve otomasyon

| Rehber | İçerik |
|---|---|
| [Appium ve Appium Inspector](./appium-integration.md#türkçe) | Mercury'nin Appium adresi, tarayıcıda Inspector, capability'ler, CI akışı |
| [Automation API](./automation-api.md#türkçe) | Cihaz ayırma ve bırakma, Builds sayfası, Ruby/Java/Playwright/Python örnekleri |
| [Paralel koşum](./parallel-execution.md#türkçe) | Aynı anda birden fazla cihaz, worker stratejisi, CI matrisi |
| [Yapay zekâ asistanları (MCP)](./mcp.md#türkçe) | Copilot, Claude veya Cursor ile cihaz ayırma ve kullanma |
| [API referansı](./API.md#türkçe) | Kimlik doğrulama, endpoint'ler, Swagger |

### Referans

| Rehber | İçerik |
|---|---|
| [Mimari](./mimari.md) | Bileşenler ve veri akışı |
| [Docker servisleri ve loglar](./docker-logs.md#türkçe) | Her container'ın ne yaptığı, hangi loga bakılacağı, **Logs** sayfası |
| [Bakımcılar](./maintainers.md#türkçe) | Kaynaktan derleme, testleri çalıştırma, WebDriverAgent, sürüm yayınlama |
| [Değişiklik günlüğü](../CHANGELOG.md) | Her sürümdeki değişiklikler |
