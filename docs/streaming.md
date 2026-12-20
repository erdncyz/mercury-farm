# Screen Streaming (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### How each device streams

| Device | Source | Notes |
|---|---|---|
| Android | scrcpy H.264 over WebRTC or the screen WebSocket | Low latency; MJPEG is the fallback |
| iPhone/iPad, iOS 27+ | Native CoreDevice stream (HEVC) over the RemoteXPC tunnel, transcoded to H.264 | Full resolution, up to 60 fps; no stream without the tunnel |
| iPhone/iPad below iOS 27 | WebDriverAgent MJPEG, re-encoded to H.264 | About 15–20 fps, limited by XCTest screenshots |
| iPhone/iPad below iOS 27, experimental | USB screen mirroring (`IOS_SCREEN_CAPTURE_MODE=auto`) | About 30 fps. Starting mirroring re-enumerates the device on USB, dropping its WDA connection for about 2 s; the provider needs the macOS **Camera** permission |
| iOS simulators | Meta idb | |

Streams pause when the browser tab is hidden, and iOS resolution follows the
viewer's window size.

### Settings

Edit `~/.mercury-farm/config/variables.env`, then apply with
`~/.mercury-farm/mercury up` (Docker, Android) and
`~/.mercury-farm/mercury ios-auto` (iOS).

| Variable | New install | Effect |
|---|---|---|
| `SCREEN_FRAME_RATE` | `24` | Android and MJPEG frame rate; higher is smoother and uses more bandwidth |
| `SCREEN_JPEG_QUALITY` | `25` | JPEG quality (1–100) of MJPEG streams |
| `SCREEN_WEBRTC_ENABLED` | `true` | H.264/WebRTC for Android; `false` falls back to MJPEG |
| `SCREEN_WEBRTC_BITRATE` | `1500000` | H.264 bitrate in bit/s; 3–4 Mbps gives crisper text |
| `SCREEN_WEBRTC_MAX_SIZE` | `1280` | Largest encoded dimension |
| `IOS_SCREEN_FRAME_RATE` | `30` | WDA screenshot rate for iOS below 27 |
| `IOS_SCREEN_MIRROR_FRAME_RATE` | `60` | Frame rate cap for the iOS 27+ stream and USB mirroring |
| `IOS_SCREEN_NATIVE_BITRATE` | `4000000` | H.264 bitrate of the iOS 27+ stream |
| `IOS_SCREEN_CAPTURE_MODE` | `native` | iOS below 27: `native`/`mjpeg` (WDA), experimental `auto` (mirroring, then WDA) or `avcapture` (mirroring only) |
| `IOS_WDA_MJPEG_QUALITY` | `10` | WDA JPEG quality |
| `IOS_WDA_MJPEG_SCALING` | `50` | WDA screenshot scaling cap in percent |
| `IOS_WDA_WAIT_FOR_IDLE_TIMEOUT` | `0` | Seconds WDA waits for an idle UI before a tap; `0` reacts fastest |

### WebRTC network

The H.264 WebSocket path needs no extra ports. WebRTC uses UDP
`13000-13100` (Android) and `13101-13200` (iOS) and advertises the Mercury
address. When browsers reach Mercury through a different (NAT) address, set:

```env
SCREEN_WEBRTC_PUBLIC_IP=203.0.113.10
```

If direct UDP is blocked, add STUN/TURN servers as a JSON array in the browser
`RTCIceServer` format; keep TURN credentials out of version control:

```env
SCREEN_WEBRTC_ICE_SERVERS=[{"urls":"turn:turn.example.com:3478","username":"mercury","credential":"replace-me"}]
```

---

## Türkçe

### Cihazlar nasıl yayın yapar

| Cihaz | Kaynak | Notlar |
|---|---|---|
| Android | WebRTC veya ekran WebSocket'i üzerinden scrcpy H.264 | Düşük gecikme; yedek MJPEG |
| iOS 27+ iPhone/iPad | RemoteXPC tüneli üzerinden yerel CoreDevice akışı (HEVC), H.264'e dönüştürülür | Tam çözünürlük, 60 fps'e kadar; tünel yoksa akış yok |
| iOS 27 altı iPhone/iPad | WebDriverAgent MJPEG, H.264'e yeniden kodlanır | XCTest ekran görüntüleri nedeniyle yaklaşık 15–20 fps |
| iOS 27 altı iPhone/iPad, deneysel | USB ekran yansıtma (`IOS_SCREEN_CAPTURE_MODE=auto`) | Yaklaşık 30 fps. Yansıtma başlayınca cihaz USB'de yeniden tanıtılır ve WDA bağlantısı yaklaşık 2 sn kopar; provider macOS **Kamera** izni ister |
| iOS simülatörleri | Meta idb | |

Tarayıcı sekmesi gizlenince akış durur; iOS çözünürlüğü izleyicinin pencere
boyutuna uyar.

### Ayarlar

`~/.mercury-farm/config/variables.env` dosyasını düzenleyip
`~/.mercury-farm/mercury up` (Docker, Android) ve
`~/.mercury-farm/mercury ios-auto` (iOS) ile uygulayın.

| Değişken | Yeni kurulumda | Etkisi |
|---|---|---|
| `SCREEN_FRAME_RATE` | `24` | Android ve MJPEG kare hızı; yüksek değer daha akıcıdır, daha çok bant genişliği kullanır |
| `SCREEN_JPEG_QUALITY` | `25` | MJPEG akışlarının JPEG kalitesi (1–100) |
| `SCREEN_WEBRTC_ENABLED` | `true` | Android için H.264/WebRTC; `false` MJPEG'e döner |
| `SCREEN_WEBRTC_BITRATE` | `1500000` | H.264 bit hızı (bit/s); 3–4 Mbps daha net yazı verir |
| `SCREEN_WEBRTC_MAX_SIZE` | `1280` | En büyük kodlanan boyut |
| `IOS_SCREEN_FRAME_RATE` | `30` | iOS 27 altı için WDA ekran görüntüsü hızı |
| `IOS_SCREEN_MIRROR_FRAME_RATE` | `60` | iOS 27+ akışı ve USB yansıtma için kare hızı üst sınırı |
| `IOS_SCREEN_NATIVE_BITRATE` | `4000000` | iOS 27+ akışının H.264 bit hızı |
| `IOS_SCREEN_CAPTURE_MODE` | `native` | iOS 27 altı: `native`/`mjpeg` (WDA), deneysel `auto` (önce yansıtma, sonra WDA) veya `avcapture` (yalnızca yansıtma) |
| `IOS_WDA_MJPEG_QUALITY` | `10` | WDA JPEG kalitesi |
| `IOS_WDA_MJPEG_SCALING` | `50` | WDA ekran görüntüsü ölçek üst sınırı (yüzde) |
| `IOS_WDA_WAIT_FOR_IDLE_TIMEOUT` | `0` | WDA'nın dokunmadan önce arayüzün boşta kalmasını beklediği saniye; `0` en hızlı tepkidir |

### WebRTC ağı

H.264 WebSocket yolu ek port gerektirmez. WebRTC UDP `13000-13100` (Android) ve
`13101-13200` (iOS) portlarını kullanır ve Mercury adresini bildirir. Tarayıcılar
Mercury'ye farklı (NAT) bir adresten ulaşıyorsa:

```env
SCREEN_WEBRTC_PUBLIC_IP=203.0.113.10
```

Doğrudan UDP engelliyse, tarayıcının `RTCIceServer` biçiminde JSON dizisi olarak
STUN/TURN sunucuları ekleyin; TURN şifrelerini sürüm kontrolüne koymayın:

```env
SCREEN_WEBRTC_ICE_SERVERS=[{"urls":"turn:turn.example.com:3478","username":"mercury","credential":"replace-me"}]
```
