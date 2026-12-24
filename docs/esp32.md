# ESP32 Notes (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

ESP32 support is optional.
Use it only if your iOS interaction model requires external touch/mouse-like control.

ESP32 touch is meant only for iPhones and iPads below iOS 27, which Mercury
controls through WebDriverAgent. Devices on iOS 27 or later and Apple TVs do not
use it.

> **At the moment the board has no effect.** Since v0.20.0 Mercury does not connect to
> it, even when ESP32 integration is enabled, because it looks for the size of the screen
> before measuring it. The log of the iOS provider then says
> `Device size is unknown; ESP32 touch is disabled for this session`, and all touches go
> through WebDriverAgent.

### Default behavior

Mercury starts with ESP32 integration disabled by default:

- `IOS_DISABLE_ESP32=1`

### What you need

- An ESP32 board with Bluetooth LE whose USB serial port gives `Espressif` as its
  manufacturer. Mercury uses only such boards, one for each device.
- Mercury's firmware on the board: the Arduino sketch `ESP32Mouse.ino` in
  `~/.mercury-farm/current/lib/units/ios-device/plugins/touch/ESP32Mouse/`.

### Enable ESP32 integration

Add this line to `~/.mercury-farm/config/variables.env`:

```bash
IOS_DISABLE_ESP32=0
```

Then restart the iOS provider with it:

```bash
~/.mercury-farm/mercury ios-auto
```

### Recommended approach

- Start without ESP32 first
- Verify device discovery and WDA stability
- Enable ESP32 only for scenarios that truly need it

---

## Türkçe

ESP32 desteği opsiyoneldir.
Sadece iOS etkileşim modeliniz harici touch/mouse benzeri kontrol gerektiriyorsa kullanın.

ESP32 dokunma yalnızca Mercury'nin WebDriverAgent ile kontrol ettiği iOS 27 altı
iPhone ve iPad'ler içindir. iOS 27 ve üstü cihazlar ile Apple TV'ler bunu
kullanmaz.

> **Kartın şu anda bir etkisi yok.** Mercury v0.20.0'dan beri, ESP32 entegrasyonu açık
> olsa bile karta bağlanmıyor, çünkü ekran boyutunu daha ölçmeden okumaya çalışıyor. iOS
> provider'ın logunda
> `Device size is unknown; ESP32 touch is disabled for this session` yazar ve bütün
> dokunmalar WebDriverAgent üzerinden gider.

### Varsayılan davranış

Mercury varsayılan olarak ESP32 entegrasyonunu kapalı başlatır:

- `IOS_DISABLE_ESP32=1`

### Neye ihtiyacınız var

- Bluetooth LE destekleyen ve USB seri portunda üretici olarak `Espressif` görünen bir
  ESP32 kartı. Mercury yalnızca böyle kartları, her cihaz için bir tane olmak üzere
  kullanır.
- Kartta yüklü Mercury yazılımı (firmware):
  `~/.mercury-farm/current/lib/units/ios-device/plugins/touch/ESP32Mouse/` klasöründeki
  `ESP32Mouse.ino` Arduino projesi.

### ESP32 entegrasyonunu açma

Şu satırı `~/.mercury-farm/config/variables.env` dosyasına ekleyin:

```bash
IOS_DISABLE_ESP32=0
```

Sonra iOS provider'ı bu ayarla yeniden başlatın:

```bash
~/.mercury-farm/mercury ios-auto
```

### Önerilen yaklaşım

- Önce ESP32 kapalı şekilde sistemi doğrulayın
- Cihaz keşfi ve WDA kararlılığını kontrol edin
- Sadece gerçekten gereken senaryolarda ESP32'yi açın
