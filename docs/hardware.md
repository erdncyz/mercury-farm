# Hardware and Network (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Network

A **1 Gbps** wired connection at the device location is more than enough for 20
concurrent devices; screen streaming and control use well under 10 Mbps per
device. Connect the Mercury Mac with **wired Ethernet**, not Wi-Fi: screen
streams are sensitive to jitter. The real limits are the Mac's CPU and memory,
USB hub quality and the device agents (ADB, WebDriverAgent).

### Mac

| Model | Devices |
|---|---|
| **Mac mini M2 Pro / M4 Pro** (recommended) | 10–20 devices |
| Mac mini M2 / M4 | up to about 10 devices |

iOS needs macOS and Xcode. An iOS 27+ native stream uses about three quarters
of one CPU core per watched device while its screen moves.

Keep the Mac awake: in **System Settings → Energy** (on a MacBook **Battery →
Options**), turn on the switch that prevents automatic sleeping when the display is
off. While the Mac sleeps, nobody can reach Mercury.

### USB hubs

Cheap or passive hubs are the most common cause of devices dropping.

- Use **powered hubs** with at least 20 W per port.
- Connect **at most 7–8 devices per hub**; spread 20 devices over 3 hubs.
- Plug hubs directly into the Mac; **do not chain hubs**.
- Use **short data cables (about 0.5 m)**.

### Devices

- **Android:** Developer options, USB debugging and **Stay awake** on; see
  [Android devices](./android-setup.md).
- **iPhone/iPad:** Developer Mode on, Auto-Lock **Never**; keeping devices on
  the same iOS version simplifies WebDriverAgent builds. See
  [iOS devices](./ios-setup.md).

---

## Türkçe

### Ağ

Cihazların bulunduğu yerde **1 Gbps** kablolu bağlantı 20 eş zamanlı cihaz için
fazlasıyla yeterlidir; görüntü akışı ve kontrol cihaz başına 10 Mbps'nin çok
altında kalır. Mercury Mac'ini Wi-Fi ile değil **kablolu Ethernet** ile bağlayın:
görüntü akışları gecikme dalgalanmasına duyarlıdır. Asıl sınırlar Mac'in
işlemcisi ve belleği, USB hub kalitesi ve cihaz ajanlarıdır (ADB,
WebDriverAgent).

### Mac

| Model | Cihaz |
|---|---|
| **Mac mini M2 Pro / M4 Pro** (önerilen) | 10–20 cihaz |
| Mac mini M2 / M4 | yaklaşık 10 cihaza kadar |

iOS cihazlar için macOS ve Xcode gerekir. iOS 27+ yerel akışı, ekranı hareket
ederken izlenen cihaz başına bir işlemci çekirdeğinin yaklaşık dörtte üçünü
kullanır.

Mac uyumamalıdır: **Sistem Ayarları → Enerji** bölümünde (MacBook'ta **Pil →
Seçenekler**) ekran kapalıyken otomatik uykuyu engelleyen ayarı açın. Mac uyurken
Mercury'ye kimse ulaşamaz.

### USB hub

Ucuz veya pasif hub'lar cihaz düşmelerinin en sık nedenidir.

- Port başına en az 20 W veren **güç destekli (harici beslemeli) hub** kullanın.
- Hub başına **en fazla 7–8 cihaz** bağlayın; 20 cihazı 3 hub'a dağıtın.
- Hub'ları doğrudan Mac'e takın; **hub'ları birbirine zincirlemeyin**.
- **Kısa veri kablosu (yaklaşık 0,5 m)** kullanın.

### Cihazlar

- **Android:** Geliştirici seçenekleri, USB hata ayıklama ve **Uyanık kal**
  açık; bkz. [Android cihazlar](./android-setup.md#türkçe).
- **iPhone/iPad:** Geliştirici Modu açık, Otomatik Kilit **Asla**; cihazları
  aynı iOS sürümünde tutmak WebDriverAgent derlemesini kolaylaştırır. Bkz.
  [iOS cihazlar](./ios-setup.md#türkçe).
