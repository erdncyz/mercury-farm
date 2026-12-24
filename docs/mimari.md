# Mercury Device Farm — Mimari Dokümanı

[English](./architecture.md) · [Dokümantasyon dizini](./index.md#türkçe)

> **Platform:** macOS (iOS otomasyonu host üzerinde Xcode gerektirdiği için macOS'a göre optimize edilmiştir)  
> **Lisans:** Apache-2.0 (web arayüzü tescillidir)

---

## İçindekiler

1. [Genel Bakış](#1-genel-bakış)
2. [Yüksek Seviye Mimari](#2-yüksek-seviye-mimari)
3. [Teknoloji Yığını (Tech Stack)](#3-teknoloji-yığını-tech-stack)
4. [Backend Mimarisi](#4-backend-mimarisi)
   - 4.1 [Microservice Yapısı (CLI Tabanlı)](#41-microservice-yapısı-cli-tabanlı)
   - 4.2 [Servis Kataloğu](#42-servis-kataloğu)
   - 4.3 [Mesajlaşma Katmanı (ZeroMQ + Protocol Buffers)](#43-mesajlaşma-katmanı-zeromq--protocol-buffers)
   - 4.4 [Veritabanı Katmanı (MongoDB)](#44-veritabanı-katmanı-mongodb)
   - 4.5 [Kimlik Doğrulama (Auth)](#45-kimlik-doğrulama-auth)
   - 4.6 [REST API](#46-rest-api)
   - 4.7 [WebSocket Sunucusu](#47-websocket-sunucusu)
   - 4.8 [Otomasyon](#48-otomasyon)
5. [Frontend Mimarisi](#5-frontend-mimarisi)
   - 5.1 [Uygulama Giriş Noktası ve Provider Zinciri](#51-uygulama-giriş-noktası-ve-provider-zinciri)
   - 5.2 [Routing (Yönlendirme)](#52-routing-yönlendirme)
   - 5.3 [State Management (Durum Yönetimi)](#53-state-management-durum-yönetimi)
   - 5.4 [Dependency Injection (InversifyJS)](#54-dependency-injection-inversifyjs)
   - 5.5 [API Katmanı](#55-api-katmanı)
   - 5.6 [Bileşen Organizasyonu](#56-bileşen-organizasyonu)
   - 5.7 [Uluslararasılaştırma (i18n)](#57-uluslararasılaştırma-i18n)
6. [Cihaz Yaşam Döngüsü](#6-cihaz-yaşam-döngüsü)
   - 6.1 [Android Cihaz Akışı](#61-android-cihaz-akışı)
   - 6.2 [iOS Cihaz Akışı](#62-ios-cihaz-akışı)
   - 6.3 [Ekran Streaming Mimarisi](#63-ekran-streaming-mimarisi)
   - 6.4 [Reaper (Temizleyici) Mekanizması](#64-reaper-temizleyici-mekanizması)
   - 6.5 [Simülatörler ve TV'ler](#65-simülatörler-ve-tvler)
7. [Altyapı ve Deployment](#7-altyapı-ve-deployment)
   - 7.1 [Docker Compose Topolojisi](#71-docker-compose-topolojisi)
   - 7.2 [Nginx Reverse Proxy](#72-nginx-reverse-proxy)
   - 7.3 [SSL/TLS](#73-ssltls)
   - 7.4 [Ağ Topolojisi](#74-ağ-topolojisi)
8. [Wire Protokolü (Mesaj Tipleri)](#8-wire-protokolü-mesaj-tipleri)
9. [Dizin Yapısı](#9-dizin-yapısı)
10. [Güvenlik Mimarisi](#10-güvenlik-mimarisi)

---

## 1. Genel Bakış

Mercury Device Farm, gerçek telefon, tablet ve TV'leri tarayıcı üzerinden uzaktan kontrol etmeye olanak tanıyan bir **cihaz çiftliği (device farm)** platformudur. Kullanıcılar web arayüzü üzerinden cihazları görebilir, rezerve edebilir, ekranlarını canlı olarak izleyebilir, dokunmatik girdiler gönderebilir, uygulama yükleyebilir ve ADB/shell komutları çalıştırabilir. Otomatik testler, betikler ve yapay zekâ asistanları aynı cihazları Appium, REST API ve MCP üzerinden kullanır.

### Temel Yetenekler

| Yetenek | Açıklama |
|---------|----------|
| **Gerçek Zamanlı Ekran Streaming** | WebRTC ya da WebSocket üzerinden canlı H.264 video, yedeği MJPEG; LG TV ve Roku'lardan tek tek kareler. Bkz. [Görüntü akışı](./streaming.md#türkçe) |
| **Uzaktan Dokunmatik Kontrol** | Tarayıcıdan dokunma, kaydırma, yazma gibi girdiler; Android TV, Apple TV, LG TV ve Roku için kumanda tuşları |
| **Uygulama Yönetimi** | Uygulama yükleme ve kaldırma (APK, IPA, TV paketleri); Samsung, LG ve Roku TV'lerin uygulamalarını listeleme ve açma |
| **Grup & Takım Yönetimi** | Cihazları gruplara ayırma, zamanlama, kullanıcı/takım bazlı erişim |
| **Çoklu Auth Desteği** | Mock, LDAP, OAuth2, OpenID Connect, SAML2. Bkz. [Giriş yöntemleri](./authentication.md#türkçe) |
| **Dosya Sistemi Erişimi** | Android cihazların ve iOS simülatörlerinin dosyalarına göz atma ve indirme |
| **Medya Yükleme** | Fotoğraf ve videoları Android galerisine yükleme (iOS desteklenmez) |
| **Pano Erişimi** | Android ve iOS cihaz panosundaki metni okuma ve güncelleme |
| **Shell Erişimi** | Android cihazlarda shell komutları; [kendi bilgisayarınızdan](./android-setup.md#kendi-makinenden-adb-ile-bağlan) ADB ile bağlanma |
| **Logcat Streaming** | Android cihazların (logcat), iPhone'ların, iPad'lerin, iOS simülatörlerinin ve Roku'daki bir uygulamanın loglarını gerçek zamanlı izleme |
| **Test Otomasyonu** | Inspector'lı Appium sunucusu ve test koşumları için cihaz ayıran, sonuçları saklayan API. Bkz. [4.8](#48-otomasyon) |
| **Yapay Zekâ Asistanları** | Asistanların cihaz bulmasını, ayırmasını ve cihaza bağlanmasını sağlayan MCP endpoint'i. Bkz. [MCP](./mcp.md#türkçe) |
| **Kullanım Raporu ve Loglar** | Admin'ler için: kimin hangi cihazı ne kadar kullandığı, Mercury'nin kendi uyarı ve hataları. Bkz. [4.8](#48-otomasyon) |
| **iOS Simülatörleri** | iPhone Duo dahil, Mac'te çalışan simülatörler. Bkz. [Simülatörler](./ios-setup.md#simülatörler-ve-iphone-duo) |
| **Android TV Desteği** | USB ya da ağ üzerinden. Bkz. [Android TV](./android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı) |
| **Apple TV Desteği** | Ağ üzerinden canlı ekran, kumanda tuşları ve yazma (deneysel). Bkz. [Apple TV](./apple-tv.md#türkçe) |
| **Tizen TV Desteği** | Samsung TV'lerde uygulama açma, inceleme ve yükleme; canlı ekran ve kumanda tuşu yok (deneysel). Bkz. [Samsung TV](./smart-tv-tizen.md#türkçe) |
| **LG TV ve Roku Desteği** | Ağ üzerinden kumanda tuşları, yazma, görüntü ve uygulamalar (deneysel). Bkz. [LG TV ve Roku](./lg-roku.md#türkçe) |
| **VNC Desteği** | VNC sunucusu arkasındaki cihaz; worker'ı (`vnc-device`) elle başlatılır |

---

## 2. Yüksek Seviye Mimari

```
┌───────────────────────────────────────────┐   ┌──────────────────────────────────────────┐
│                 OTOMASYON                 │   │                 TARAYICI                 │
│ testler, betikler, yapay zekâ asistanları │   │  React arayüzü, canlı ekran, Inspector   │
└─────────────────────┬─────────────────────┘   └───────────────┬──────────────────────┬───┘
                      │ HTTP, HTTPS                 HTTPS, WSS  │        WebRTC (UDP)  │
                      ▼                                         ▼                      │
┌──────────────────────────────────────────────────────────────────────────────────┐   │
│                NGINX   :443 (HTTPS) / :80 (HTTP, yönlendirme yok)                │   │
│ ┌────────────────┬──────────┬───────────────┬──────────────┬───────────────────┐ │   │
│ │ /  /auth/  /s/ │  /api/   │  /socket.io/  │   /appium/   │   /d/…/<port>/    │ │   │
│ │                │          │               │  /inspector  │                   │ │   │
│ └────────┬───────┴─────┬────┴───────┬───────┴───────┬──────┴─────────┬─────────┘ │   │
└──────────┼─────────────┼────────────┼───────────────┼────────────────┼───────────┘   │
           ▼             ▼            ▼               ▼                │               │
   ┌───────────────┐ ┌───────┐  ┌───────────┐ ┌───────────────┐        │               │
   │      app      │ │  api  │  │ websocket │ │    Appium     │        │               │
   │    auth-*     │ │ REST  │  │ Socket.IO │ │     :4723     │        │ canlı ekran   │
   │   storage-*   │ │  MCP  │  │           │ │    Mac'te     │        │               │
   └───────────────┘ └───┬───┘  └─────┬─────┘ └───────┬───────┘        │               │
                         │ ZeroMQ     │               │ uzak adres     │               │
                         ▼            ▼               ▼                ▼               ▼
┌─────────────────────────────────────────────┐   ┌────────────────────────────────────────┐
│          TriProxy-App (app tarafı)          │   │           CİHAZ WORKER'LARI            │
│    PUB :7150   DEALER :7160   PULL :7170    │   │         cihaz başına bir süreç         │
└──────────────────────┬──────────────────────┘   │                                        │
            komutlar ▼ │ ▲ yanıtlar, olaylar      │ Docker'da, provider başlatır:          │
┌──────────────────────┴──────────────────────┐   │   Android, Android TV, LG TV, Roku     │
│                  processor                  │   │                                        │
│         iki taraf arasındaki köprü          │   │ Mac'te, ios-provider başlatır:         │
└──────────────────────┬──────────────────────┘   │   iPhone, iPad, Apple TV, simülatör    │
            komutlar ▼ │ ▲ yanıtlar, olaylar      │                                        │
┌──────────────────────┴──────────────────────┐   │ Mac'te, elle başlatılır:               │
│         TriProxy-Dev (cihaz tarafı)         │   │   Samsung TV                           │
│    PUB :7250   DEALER :7260   PULL :7270    ├◄─►┤                                        │
└─────────────────────────────────────────────┘   └────────────────────────────────────────┘

┌────────────────────────────┐ ┌────────────────────────────┐ ┌────────────────────────────┐
│   MongoDB (replica set)    │ │           reaper           │ │       groups-engine        │
│                            │ │                            │ │                            │
│   kullanıcılar, gruplar,   │ │ heartbeat'i kesilen cihazı │ │ grupların cihaz listesini  │
│ cihazlar, koşumlar, loglar │ │   kayıp olarak bildirir    │ │        doğru tutar         │
└────────────────────────────┘ └────────────────────────────┘ └────────────────────────────┘
```

- **Tek giriş.** Tarayıcılar ve testler Mercury'ye Nginx üzerinden ulaşır. İki istisna vardır: WebRTC videosu UDP ile cihaz worker'ından doğrudan tarayıcıya gider ([6.3](#63-ekran-streaming-mimarisi)); başka bir bilgisayardaki araç da ayrılmış bir cihazın uzak adresine doğrudan bağlanır ([4.8](#48-otomasyon)).
- **Komutlar ve yanıtlar.** `api` ve `websocket` bir komutu mesaj hattının app tarafına bırakır. Processor onu cihaz tarafına geçirir; cihazın worker'ı orada duyar. Yanıtlar ve olaylar aynı yoldan geri gelir ([4.3](#43-mesajlaşma-katmanı-zeromq--protocol-buffers)).
- **Cihaz başına bir worker.** Her cihazın kendi süreci vardır. Süreç sonlanırsa yalnızca o cihaz etkilenir ([6](#6-cihaz-yaşam-döngüsü)).
- **Durum tek yerde.** Kullanıcılar, gruplar, cihazlar ve test koşumları MongoDB'dedir. Worker'ların bildirdiklerini oraya processor yazar ([4.4](#44-veritabanı-katmanı-mongodb)).

---

## 3. Teknoloji Yığını (Tech Stack)

Tablolarda yalnızca ana sürüm yazar. Kesin sürümler `package.json` ve `ui/package.json` dosyalarındadır.

### Backend

| Kategori | Teknoloji | Versiyon | Kullanım Amacı |
|----------|-----------|----------|----------------|
| **Runtime** | Node.js | 26 | Sunucu çalışma ortamı |
| **Dil** | TypeScript + JavaScript | 5 | Tip güvenli geliştirme |
| **HTTP Framework** | Express.js | 5 | REST API ve statik dosya sunumu |
| **Veritabanı** | MongoDB | 7 | Belge tabanlı veri depolama (Replica Set) |
| **Mesajlaşma** | ZeroMQ (zeromq) | 6 | Servisler arası asenkron mesajlaşma |
| **Serileştirme** | Protocol Buffers (protobuf-ts) | 2 | İkili mesaj serileştirme |
| **WebSocket** | Socket.IO | 4 | Gerçek zamanlı istemci-sunucu iletişimi |
| **WebSocket (Ham)** | ws | 8 | İkili ekran streaming |
| **WebRTC** | werift | 0.x | UDP üzerinden ekran videosu |
| **Kimlik Doğrulama** | Passport.js | 0.x | OAuth2 ve SAML2 ile giriş |
| **OpenID Connect** | openid-client | 5 | OpenID Connect ile giriş |
| **JWT** | jws | 3 | Token tabanlı yetkilendirme |
| **Pluginler** | @devicefarmer/stf-syrup | 2 | Bir cihaz worker'ının pluginlerini yükler |
| **Cihaz İletişimi** | @u4/adbkit | 5 | Android ADB protokolü |
| **Android Video** | scrcpy server | — | Ekranın H.264 videosu; sunucu `lib/units/device/resources/` altındadır |
| **Ekran Yakalama** | minicap-prebuilt | 1 | Android ekran görüntüleri ve yedek MJPEG yayını |
| **Dokunma Girdisi** | minitouch-prebuilt | 1 | Android dokunma simülasyonu |
| **iOS Otomasyonu** | WebDriverAgent (Appium) | 17 | iOS testleri ve iOS 27 altında elle kontrol |
| **iOS Tüneli** | appium-ios-remotexpc | 6 | iOS ve tvOS 27 ve sonrası için RemoteXPC tüneli |
| **iOS Video** | @appium/media-proxy | 1 | iOS ve tvOS 27 ve sonrasının HEVC yayınını H.264'e çevirir |
| **iOS Simülatörleri** | node-simctl | 10 | Simülatörleri bulur; Meta idb onları gösterir ve kontrol eder |
| **Tizen** | chrome-remote-interface | 0.x | Samsung TV uygulamalarını inceleme; TV'ye Samsung'un `sdb` aracıyla ulaşılır |
| **LG TV, Roku** | SSAP (WebSocket), ECP (HTTP) | — | Uzaktan kumanda; LG uygulamaları `ssh` ile yüklenir |
| **USB (iOS)** | @irdk/usbmux | 0.x | iOS USB multiplexing |
| **Dosya Depolama** | @aws-sdk/client-s3 | 3 | S3 uyumlu nesne depolama |
| **Görüntüler** | sharp | 0.x | Ekran görüntülerini küçültür ve doğru yöne çevirir |
| **Hata İzleme** | @sentry/node | 11 | Hata raporlama, yalnızca `SENTRY_DSN` ile |
| **CLI Framework** | yargs | 17 | Komut satırı arayüzü |
| **API Dokümantasyonu** | swagger-ui-express + express-openapi | 5 / 12 | OpenAPI/Swagger |
| **MCP** | @modelcontextprotocol/server | 2 | Yapay zekâ asistanları için MCP endpoint'i |
| **Rate Limiting** | express-rate-limit | 8 | API istek hız sınırlama |
| **Serialport** | serialport | 13 | [ESP32 kartı](./esp32.md#türkçe) ile seri port iletişimi |
| **VNC** | rfb2 | 0.x | VNC protokol desteği |
| **LDAP** | ldapjs | 1 | LDAP dizin entegrasyonu |

### Frontend

| Kategori | Teknoloji | Versiyon | Kullanım Amacı |
|----------|-----------|----------|----------------|
| **UI Framework** | React | 18 | Bileşen tabanlı kullanıcı arayüzü |
| **Build Tool** | Vite | 6 | Hızlı geliştirme ve derleme |
| **Transpiler** | SWC (via @vitejs/plugin-react-swc) | 3 | Hızlı TypeScript/JSX dönüşümü |
| **Dil** | TypeScript | 5 | Tip güvenli frontend geliştirme |
| **State Management** | MobX | 6 | Reaktif durum yönetimi |
| **State Persistence** | mobx-persist-store | 1 | MobX state'i localStorage'a kaydetme |
| **Server State** | TanStack React Query | 5 | API veri yönetimi, cache, retry |
| **DI Container** | InversifyJS | 6 | Bağımlılık enjeksiyonu |
| **Routing** | React Router | 7 | Hash tabanlı sayfa yönlendirme |
| **UI Kit** | Kendi bileşenleri (`src/components/ds`, CSS modülleri) | — | Temel UI bileşenleri |
| **İkonlar** | lucide-react | 1 | İkonlar |
| **HTTP Client** | Axios | 1 | REST API istekleri |
| **WebSocket Client** | Socket.IO Client | 4 | Gerçek zamanlı iletişim |
| **i18n** | i18next + react-i18next | 23 / 15 | Çoklu dil desteği (EN, TR) |
| **Tarih** | date-fns | 4 | Tarih işlemleri |
| **Raporlar** | pdfmake, write-excel-file | 0.x / 4 | PDF ve Excel dosyaları |
| **Test** | Vitest + Testing Library | 3 / 16 | Birim testleri |
| **Mock** | MSW (Mock Service Worker) | 2 | API mock'lama |
| **Kod Üretimi** | Orval | 7 | OpenAPI'den TypeScript tipleri ([5.5](#55-api-katmanı)) |
| **Scaffolding** | Plop | 4 | Kod şablonu üretici |
| **Linting** | ESLint + Prettier + Stylelint | 9 / 3 / 16 | Kod kalitesi |
| **SVG** | vite-plugin-svgr | 4 | SVG → React bileşen dönüşümü |

### Altyapı

| Kategori | Teknoloji | Kullanım Amacı |
|----------|-----------|----------------|
| **Konteynerizasyon** | Docker + Docker Compose | Servis orkestrasyonu |
| **Reverse Proxy** | Nginx | TLS sonlandırma, routing, WebSocket proxy |
| **SSL** | OpenSSL (self-signed, `scripts/generate-ssl.sh`) | Otomatik self-signed sertifika üretimi |
| **Veritabanı** | MongoDB 7 (Replica Set) | Change Streams desteği için RS |
| **Mac'teki Servisler** | launchd | iOS provider'ı, RemoteXPC tünelini ve Appium'u çalışır tutar |
| **Test Sunucusu** | XCUITest ve UiAutomator2 sürücüleriyle Appium 4 | iOS ve Android testleri, Inspector; sürümler `scripts/install-appium.sh` dosyasındadır |

---

## 4. Backend Mimarisi

### 4.1 Microservice Yapısı (CLI Tabanlı)

Mercury'nin backend'i **tek bir monorepo** içinde yaşayan ancak **bağımsız süreçler** olarak çalıştırılan bir mikroservis mimarisi kullanır. Her servis `mercury <komut>` CLI komutuyla başlatılır:

```bash
mercury api --port 3000 --secret=xxx
mercury app --port 3000 --auth-url https://...
mercury provider --adb-host 127.0.0.1 --connect-sub tcp://...
```

Bu yaklaşım **yargs** CLI framework'ü ile gerçekleştirilir. Her komut modülü şunları dışa aktarır:
- `command` — Komut adı
- `describe` — Açıklama (bazı iç komutlarda yoktur)
- `builder` — CLI argümanları tanımı
- `handler` — Çalışma fonksiyonu

Mercury konteynerleri aynı Docker imajını kullanır (farklı `command` ile başlatılır), bu da dağıtımı basitleştirir. Nginx ve MongoDB kendi imajlarıyla çalışır. iOS provider, onun worker'ları ve Samsung TV worker'ı aynı CLI ile doğrudan Mac üzerinde çalışır.

Kurulu bir Mac'teki `~/.mercury-farm/mercury` ise başka bir programdır: `mercury up`, `mercury update`, `mercury auth` gibi işleri yapan yönetim komutu (`scripts/mercuryctl.sh`). Yukarıdaki komutları tanımaz. Projenin bir kopyasında `node bin/mercury.mjs <komut> --help` bir servisin seçeneklerini listeler.

### 4.2 Servis Kataloğu

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                 TEMEL SERVİSLER                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ app                   │ Web arayüzünü sunar (React)                             │
│ api                   │ REST API, Swagger ve MCP; rezervasyonları yürütür       │
│ auth-*                │ Giriş: mock, ldap, oauth2, openid ya da saml2           │
│ websocket             │ Açık sayfaların Socket.IO bağlantısı                    │
│ processor             │ App ve cihaz tarafı arasındaki köprü; durumu yazar      │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                CİHAZ SERVİSLERİ                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ provider              │ Android cihaz, LG TV ve Roku worker'larını başlatır     │
│ device                │ Bir Android cihazın ya da Android TV'nin worker'ı       │
│ tv-device             │ Bir LG TV'nin ya da Roku'nun worker'ı                   │
│ ios-provider          │ Mac'te Apple cihazların worker'larını başlatır          │
│ ios-device            │ Bir iPhone, iPad, Apple TV ya da simülatörün worker'ı   │
│ tizen-device          │ Mac'te bir Samsung TV'nin worker'ı                      │
│ vnc-device            │ VNC sunucusu arkasındaki bir cihazın worker'ı           │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                               ALTYAPI SERVİSLERİ                                │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ triproxy              │ ZeroMQ mesaj proxy'si (PUB/DEALER/PULL)                 │
│ reaper                │ Heartbeat'i kesilen cihazları bildirir                  │
│ groups-engine         │ Grupların cihaz listelerini doğru tutar                 │
│ poorxy                │ Geliştirmede Nginx'in yerini tutan proxy                │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                               DEPOLAMA SERVİSLERİ                               │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ storage-temp          │ Yüklenen dosyaları bir süre saklar                      │
│ storage-plugin-apk    │ Yüklenen APK'ları sunar, manifest'lerini okur           │
│ storage-plugin-image  │ Ekran görüntülerini sunar, istenirse küçültür           │
│ storage-s3            │ Yüklenen dosyaları bir S3 bucket'ında saklar            │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                  VERİ YÖNETİMİ                                  │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ migrate               │ Koleksiyonları oluşturur; grup ve kotaları düzeltir     │
│ migrate-to-mongo      │ Eski bir RethinkDB veritabanını MongoDB'ye kopyalar     │
│ log-mongodb           │ Cihaz worker'larının loglarını MongoDB'ye yazar         │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                YARDIMCI ARAÇLAR                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ doctor                │ Node.js, MongoDB, ZeroMQ, ProtoBuf ve ADB'yi denetler   │
│ generate-fake-*       │ Test verisi oluşturur (device, user, group)             │
│ generate-service-user │ Servis hesabı oluşturur                                 │
│ local                 │ Geliştirme: her birim kendi sürecinde                   │
└───────────────────────┴─────────────────────────────────────────────────────────┘
```

Kurulum `vnc-device`, `poorxy`, `storage-s3`, `migrate-to-mongo`, `log-mongodb` ve yardımcı araçları başlatmaz. Gerektiğinde elle başlatın.

### 4.3 Mesajlaşma Katmanı (ZeroMQ + Protocol Buffers)

Mercury, servisler arası iletişim için **ZeroMQ** mesaj kuyruğu sistemi kullanır. İki ayrı **TriProxy** örneği mesaj yönlendirmesini sağlar: biri app tarafı, biri cihaz tarafı için. İkisini processor bağlar.

#### TriProxy Mimarisi

```
             APP TARAFI                                           CİHAZ TARAFI
┌───────────────┐ ┌────────────────┐                  ┌──────────────────────────────────┐
│ groups-engine │ │ api, websocket │                  │ provider'lar, worker'lar, reaper │
└───────┬───────┘ └──┬────────▲────┘                  └───────┬────────────────▲─────────┘
        │ PUSH       │ PUSH   │ SUB                           │ PUSH           │ SUB
        ▼            ▼        │                               ▼                │
┌─────────────────────────────┴────┐                  ┌────────────────────────┴─────────┐
│ PULL :7170             PUB :7150 │                  │ PULL :7270             PUB :7250 │
│           TriProxy-App           │                  │           TriProxy-Dev           │
│           DEALER :7160           │                  │           DEALER :7260           │
└─────────────────▲────────────────┘                  └────────────────▲─────────────────┘
                  │                 ┌────────────────┐                 │
                  └────────────────►│   processor    │◄────────────────┘
                                    └────────────────┘
```

App tarafından gelen bir komutu processor değiştirmeden cihaz tarafına geçirir. Cihaz tarafının gönderdiği her şeyi de processor duyar: durumu MongoDB'ye yazar, sayfaların ve API'nin ihtiyaç duyduklarını iletir. Kullanıcı ve grup bildirimleri aynı yolu izler: API, websocket ve grup motoru bunları cihaz tarafına bırakır, processor da bütün sayfalara gönderir. Grup motoru yalnızca gönderir, hiçbir mesaj duymaz.

#### ZeroMQ Soket Desenleri

| Desen | Kullanım |
|-------|----------|
| **PUSH/PULL** | Servis, mesajını proxy'ye verir |
| **DEALER** | Her proxy ile processor arasındaki çift yönlü bağlantı |
| **PUB/SUB** | Proxy, processor'dan geleni yayınlar. Servis yalnızca abone olduğu kanalları duyar |

#### Protocol Buffers Zarf Yapısı

Tüm mesajlar bir `Envelope` içine sarılır:

```protobuf
message Envelope {
    required google.protobuf.Any message = 2;
    optional string channel = 3;
}
```

Her mesaj bir kanala gider: herkese, tek bir cihaza ya da tek bir kullanıcıya. ZeroMQ, kanalın adını zarfın önünde taşır. Zarftaki `channel` alanı yalnızca isteklerde doludur ve gönderenin yanıtı beklediği kanalı gösterir. Yanıt, sıfır ya da daha fazla `TransactionProgressMessage` ve sonda bir `TransactionDoneMessage` olarak gelir.

### 4.4 Veritabanı Katmanı (MongoDB)

#### Bağlantı Konfigürasyonu

- **Veritabanı:** `mercury` (varsayılan, `MONGODB_DB_NAME` ile değiştirilebilir)  
- **Bağlantı:** `MONGODB_PORT_27017_TCP` env değişkeni veya `mongodb://127.0.0.1:27017`  
- **Replica Set:** `mercury-rs` (Change Streams için zorunlu)

#### Koleksiyon Yapısı

| Koleksiyon | Birincil Anahtar | Açıklama |
|------------|------------------|----------|
| `users` | `email` | Kullanıcı profilleri ve ayarları |
| `devices` | `serial` | Cihaz durumları ve meta verileri |
| `groups` | `id` | Cihaz grupları ve zamanlama |
| `teams` | — | Takım yapıları |
| `accessTokens` | `id` | API erişim token'ları |
| `builds` | `id` | Test koşumları ve senaryolarının sonuçları |
| `deviceUsage` | `id` | Hangi cihazı kimin ne kadar süre kullandığı |
| `mercuryLogs` | — | Mercury'nin son bir haftalık uyarı ve hataları (**Logs** sayfası) |
| `statistics` | — | Bir kullanımın başlaması ve bitmesi gibi olaylar |
| `logs` | `id` | Cihaz worker'larının log satırları; yalnızca `log-mongodb` yazar |
| `vncauth` | `password` | VNC parolaları; Mercury bunları yalnızca okur |
| `stats` | `id` | `migrate-to-mongo` ile kopyalanan eski olaylar; Mercury `statistics` koleksiyonuna yazar |

Burada birincil anahtarı olan koleksiyonları `migrate` oluşturur. Diğerleri ilk kullanıldıklarında oluşur.

#### Change Streams

MongoDB'nin **Change Stream** özelliği, cihaz değişikliklerini gerçek zamanlı izlemek için kullanılır. Koleksiyonlar `changeStreamPreAndPostImages` etkin olarak oluşturulur. Grup motoru `devices` koleksiyonunu izler: bir cihaz başka bir gruba geçince iki grubun da cihaz listesini düzeltir, kullanıcısı yeni grupta değilse cihazı serbest bırakır ve açık sayfalara haber verir.

- **GroupChangeHandler** → Bir grup değişince modeller çağırır. Cihazları gruba verir ya da geri alır, ZMQ üzerinden yayınlar
- **UserChangeHandler** → Bir kullanıcı değişince modeller çağırır, ZMQ üzerinden yayınlar

Soketlerini `db.connect({push, pushdev, channelRouter})` ile vermeyen bir serviste ikisi de hiçbir şey yapmaz. API, websocket ve grup motoru verir.

#### Gruplar

Bir cihaz aynı anda iki gruptadır:

| Cihazın alanı | Anlamı |
|---|---|
| `group.origin`, `group.originName` | Cihazın ait olduğu grup: `Common` ya da sınıfı *Bookable* veya *Standard* olan bir grup |
| `group.id`, `group.name`, `group.owner`, … | Cihazın şu anda bulunduğu grup: sürüyorsa bir rezervasyon, yoksa yine ait olduğu grup. Cihazı bu grubun kullanıcıları görür ve kullanır |

Diğer sınıflardaki (*Once*, *Hourly*, *Daily*, …) gruplar, bir ya da daha çok zaman aralığı olan rezervasyonlardır. API'deki zamanlayıcı (`lib/db/handlers/group/scheduler.js`) aralık başlayınca cihazları gruba verir, bitince geri alır. Her güncellemede çalışan `migrate`, cihazları ait oldukları yere geri koyar.

#### Model Katmanı

```
lib/db/
├── index.ts           ← MongoDB bağlantı ve ZMQ soket yönetimi
├── api.ts             ← Tüm modelleri birleştiren API
├── setup.ts           ← Koleksiyon ve index oluşturma
├── tables.ts          ← Koleksiyon tanımları
├── adb-keys.js        ← Yinelenen ADB anahtarlarını siler (setup.ts çalıştırır)
├── device-names.js    ← Kayıtlı cihaz adlarının başındaki ve sonundaki boşlukları siler (setup.ts çalıştırır)
├── models/
│   ├── all/           ← Tüm entity'leri birleştiren model
│   ├── build/         ← Test koşumları ve sonuçları
│   ├── device/        ← Cihaz CRUD ve durum sorguları
│   ├── group/         ← Grup yönetimi sorguları
│   ├── team/          ← Takım yönetimi
│   ├── usage/         ← Kullanım oturumları
│   └── user/          ← Kullanıcı yönetimi
└── handlers/
    ├── group/         ← Bir grup değişince modeller çağırır; scheduler.js rezervasyonları yürütür
    └── user/          ← Bir kullanıcı değişince modeller çağırır
```

### 4.5 Kimlik Doğrulama (Auth)

Mercury'de beş giriş servisi vardır. Bunlardan biri çalışır; hangisi olduğunu `AUTH_MODE` belirler:

| Strateji | CLI Komutu | Kullanım |
|----------|-----------|----------|
| **Mock** | `auth-mock` | Varsayılan: herkes bir ad ve e-posta ile girer (form tabanlı) |
| **LDAP** | `auth-ldap` | Kurumsal dizin entegrasyonu |
| **OAuth2** | `auth-oauth2` | Üçüncü taraf OAuth2 sağlayıcılar |
| **OpenID Connect** | `auth-openid` | OpenID Connect protokolü |
| **SAML2** | `auth-saml2` | Kurumsal SAML2 SSO |

Kurulu bir Mac'te mock ve LDAP'ı `mercury auth` ayarlar. [Giriş yöntemleri](./authentication.md#türkçe) rehberi ikisini ve SAML2'yi anlatır. OAuth2 ve OpenID Connect için rehber yoktur; seçeneklerini `node bin/mercury.mjs auth-oauth2 --help` ve `node bin/mercury.mjs auth-openid --help` listeler.

Kimlik doğrulama akışı:
1. Token'ı olmayan sayfa `/auth` adresini açar; app servisi tarayıcıyı giriş servisine yönlendirir
2. Giriş servisi kullanıcıyı doğrular
3. `MERCURY_SECRET` ile imzalanmış bir **JWT token** üretir. Web arayüzü onu `localStorage`'da saklar; OAuth2, OpenID Connect ve SAML2 onu adresteki `?jwt=` ile teslim eder
4. Token `Authorization: Bearer <token>` header'ı ile API isteklerinde kullanılır
5. Socket.IO token'ı el sıkışmada (`auth.token`), cihaz ekranının WebSocket'i ise subprotocol olarak alır: `access_token.${token}`

### 4.6 REST API

- **Framework:** Express.js
- **Dokümantasyon:** OpenAPI/Swagger (`/api/v1/docs`) ve [API rehberi](./API.md#türkçe)
- **Kimlik Doğrulama:** Girişte alınan JWT ya da bir erişim token'ı; `accessTokenAuth` middleware'i denetler. Bazı işlemler admin yetkisi ister
- **Rate Limiting:** `express-rate-limit` ile istek hız sınırlaması
- **Hata İzleme:** Sentry, `SENTRY_DSN` ayarlıysa

Temel endpoint grupları:
- `/api/v1/devices` — Cihaz listeleme, detay, durum güncelleme
- `/api/v1/groups` — Grup CRUD, cihaz/kullanıcı ataması
- `/api/v1/teams`, `/api/v1/team` — Takım yönetimi
- `/api/v1/users` — Kullanıcı yönetimi, admin yetkilendirme
- `/api/v1/user` — Mevcut kullanıcı: profil, ayrılmış cihazlar, erişim token'ları, ADB anahtarları
- `/api/v1/autotests` — Bir test koşumunun cihazları
- `/api/v1/builds` — Test koşumları ve sonuçları
- `/api/v1/usage` — Cihaz kullanımı (admin'ler)
- `/api/v1/stats` — Bir olayı `statistics` koleksiyonuna kaydeder
- `/api/v1/logs` — Mercury'nin uyarı ve hataları (admin'ler)
- `/api/v1/mcp` — Yapay zekâ asistanları için MCP endpoint'i

Bir cihaz üzerinde işlem yapan API çağrıları (ayırma, bağlanma, yükleme) ZeroMQ mesajı olarak iletilir; API hiçbir zaman cihazla doğrudan konuşmaz. Rezervasyonları da API yürütür, bkz. [Gruplar](#gruplar).

### 4.7 WebSocket Sunucusu

Socket.IO tabanlı gerçek zamanlı iletişim sunucusu:

- **El sıkışmada JWT** (`auth.token`); kullanıcısı veritabanında olmalıdır
- **Kanal tabanlı abonelik** sistemi (ZMQ mesajlarına abone olma)
- **Cihaza giden komutlar** yalnızca cihazı elinde tutan kullanıcı için iletilir. Admin'ler ayrıca başkasının oturumunu sonlandırabilir ve her Android cihaza shell komutu gönderebilir
- Yayınlanan event'ler:
  - `device.change` — Cihaz durumu değişiklikleri
  - `user.<hedef>.users.<işlem>` — Kullanıcı değişiklikleri (hedef: `settings`, `view` ya da `menu`; işlem: `created`, `updated` ya da `deleted`)
  - `user.settings.groups.<işlem>`, `user.view.groups.<işlem>` — Grup değişiklikleri
  - `logcat.entry` — Bir cihazın log satırları
  - `tx.progress` / `tx.done` — İşlem ilerleme durumu

### 4.8 Otomasyon

Testler, betikler ve yapay zekâ asistanları, insanlarla aynı cihazları kullanır. Mercury onlara şunları sunar:

| Parça | Ne yapar | Rehber |
|-------|----------|--------|
| **Appium sunucusu** | Mac'te `127.0.0.1:4723` adresinde çalışır; Nginx onu `http://<MERCURY_DOMAIN>/appium` olarak sunar. `lib/appium-plugin/` altındaki plugin, oturumdan önce cihazın uzak ADB adresine bağlanır, sonra bağlantıyı keser | [Mercury'nin Appium sunucusu](./appium-integration.md#mercurynin-appium-sunucusu) |
| **Appium Inspector** | Aynı sunucunun `/inspector` adresindeki plugin'i; cihazın **Inspector** sekmesinden açılır | [Tarayıcıda Inspector](./appium-integration.md#1-tarayıcıda-appium-inspector) |
| **Otomasyon API'si** | `/api/v1/autotests` bir test koşumu için cihaz ayırır, `/api/v1/builds` koşumları sonuçlarıyla birlikte **Builds** sayfası için saklar | [Otomasyon API'si](./automation-api.md#ana-otomasyon-endpointleri), [Builds sayfası](./automation-api.md#koşumları-uidan-izleme-builds-sayfası) |
| **Kullanım ve loglar** | Admin'ler için: `/api/v1/usage` ve **Usage** sayfası hangi cihazı kimin kullandığını, `/api/v1/logs` ve **Logs** sayfası Mercury'nin uyarı ve hatalarını gösterir | [Cihaz kullanımı](./API.md#cihaz-kullanımı-admin), [Logs sayfası](./docker-logs.md#logs-sayfası) |
| **MCP** | `/api/v1/mcp` cihazları, test koşumlarını ve kullanımı tool olarak sunar. Her tool, REST API'yi kullanıcısının token'ıyla çağırır | [MCP tool'ları](./mcp.md#toollar) |

Bir test cihaza şöyle ulaşır:
1. Test, API'den bir cihaz ister. API, cihazın worker'ına `GroupMessage` gönderir ve worker cihazı ayırana kadar bekler
2. API, worker'dan uzak bir adres ister: Android'de ADB adresi, iOS'ta WebDriverAgent adresi. Teste dönen yanıtta bu adresin adı `remoteConnectUrl`'dir
3. Test bu adresi Appium'a verir: Android'de `appium:udid`, iOS'ta `appium:webDriverAgentUrl` olarak
4. Test cihazı bırakır, worker da adresi kapatır

---

## 5. Frontend Mimarisi

> Web arayüzü (UI) **tescilli/private**'dir ve `ui/` altında git submodule olarak
> bağlanan private `mercury-ui` reposunda bulunur. Public repo UI kaynağını
> içermez; hazır Docker imajı derlenmiş UI'yi zaten barındırır.

### 5.1 Uygulama Giriş Noktası ve Provider Zinciri

Uygulama `main.tsx` → `createRootWithProviders()` ile başlar:

```
<StrictMode>
  <QueryClientProvider>              ← TanStack React Query
    <DIContainerProvider>            ← InversifyJS Container
      <AppWrapper>                   ← Genel hata bildirimi, sayfa geri gelince yenileme
        <App />                      ← Ana uygulama
      </AppWrapper>
    </DIContainerProvider>
    <ReactQueryDevtools />           ← Geliştirici aracı
  </QueryClientProvider>
</StrictMode>
```

Mock ve LDAP'ın giriş sayfaları ayrı sayfalardır (`ui/auth/`, `ui/src/roots/`) ve aynı fonksiyonla başlar.

### 5.2 Routing (Yönlendirme)

**Hash Router** kullanılır (`#/devices`, `#/control/:serial`):

| Route | Sayfa | Açıklama |
|-------|-------|----------|
| `/` ve `/devices` | DevicesPage | Cihaz listesi, arama, istatistikler |
| `/control/:serial` | ControlPage | Cihaz uzaktan kontrol: ekran ve **Dashboard** sekmesi |
| `/control/:serial/info` | ControlPage | **Info** sekmesi: cihaz detay bilgileri |
| `/control/:serial/inspector` | ControlPage | **Inspector** sekmesi: Appium Inspector |
| `/control/:serial/file-explorer` | ControlPage | **Files** sekmesi |
| `/control/:serial/logs` | ControlPage | **Logs** sekmesi |
| `/control/:serial/advanced` | ControlPage | **Advanced** sekmesi |
| `/builds` | BuildsPage | Test koşumları |
| `/builds/:id` | BuildDetailPage | Cihazları ve senaryolarıyla tek bir test koşumu |
| `/usage` | UsagePage | Cihaz kullanımı (admin'ler) |
| `/log` | LogsPage | Mercury'nin uyarı ve hataları (admin'ler) |
| `/settings` | SettingsPage | Genel ayarlar |
| `/settings/keys` | SettingsPage | **Access tokens** ve **ADB keys** |
| `/settings/groups` | SettingsPage | Grup yönetimi |
| `/settings/teams` | SettingsPage | Takım yönetimi (admin'ler) |
| `/settings/devices` | SettingsPage | Cihaz ayarları (admin'ler) |
| `/settings/users` | SettingsPage | Kullanıcı yönetimi (admin'ler) |
| `/settings/shell` | SettingsPage | Shell komutları (admin'ler) |
| `/groups` | GroupsPage | `/settings/groups` adresine yönlendirir |
| `/integrations/appium` | AppiumPage | **Appium endpoint** sayfası |
| `/integrations/mcp` | McpPage | **MCP for AI agents** sayfası |

`/settings/usage` adresi `/usage` sayfasına, `/integrations` adresi `/integrations/appium` sayfasına yönlendirir; başka her adres cihaz listesini açar. Tüm route'lar `<RequireAuth />` guard bileşeniyle korunur.

### 5.3 State Management (Durum Yönetimi)

Mercury UI **hibrit** bir durum yönetimi yaklaşımı kullanır:

#### MobX (İstemci Durumu)

| Store | Kapsam | Sorumluluk |
|-------|--------|------------|
| `AuthStore` | Global (Singleton) | JWT yönetimi, localStorage persistence |
| `DeviceListStore` | Global | Socket.IO ile gerçek zamanlı cihaz listesi |
| `CurrentUserProfileStore` | Global | Oturum açmış kullanıcı bilgisi |
| `GlobalToast` | Global | Hata bildirimleri |
| `DeviceScreenStore` | Cihaz başına | WebRTC, H.264 ve MJPEG ekran yayınları ve çizimleri |
| `DeviceControlStore` | Cihaz başına | Cihaz komutları, yayın kalitesi |
| `DeviceConnection` | Cihaz başına | Cihazı alır; uzak adresini ve Inspector'ı hazırlar |
| `ShellControlStore` | Cihaz başına | Bir shell komutu ve çıktısı |

#### TanStack React Query (Sunucu Durumu)

- **MobxQuery** wrapper'ı React Query'yi MobX atom'ları ile sarar
- **MobxMutation** wrapper'ı aynısını mutation'lar için yapar
- Query key factory ile tip-güvenli sorgu anahtarları
- Retry stratejisi: Üretimde 6 deneme, geliştirmede hiç; üstel geri çekilme (1s → 30s max)

### 5.4 Dependency Injection (InversifyJS)

İki seviyeli DI container mimarisi:

```
┌────────────────────────────────────────────────────────────────┐
│ Global Container (sayfa için bir tane)                         │
│                                                                │
│ • DeviceListStore, CurrentUserProfileStore                     │
│ • GroupService, SettingsService, AccessTokenService            │
│ • AdbKeyService, LogsTrackerService, DeviceDisconnection       │
│ • UserSettingsService, GroupSettingsService                    │
│ • TeamSettingsService, DeviceSettingsService                   │
│ • ShellSettingsService                                         │
│ • Factory<MobxQuery>, Factory<MobxMutation>                    │
│ • Factory<TransactionService>                                  │
│                                                                │
│ ┌────────────────────────────────────────────────────────────┐ │
│ │ Device Container (cihaz başına bir tane)                   │ │
│ │ createDeviceContainer(serial)                              │ │
│ │                                                            │ │
│ │ • serial (sabit değer)                                     │ │
│ │ • DeviceConnection, DeviceBySerialStore                    │ │
│ │ • DeviceScreenStore, DeviceControlStore, ScalingService    │ │
│ │ • TouchService, KeyboardService, ShellControlStore         │ │
│ │ • InfoService, LogcatService, SaveLogsService              │ │
│ │ • FileExplorerService, PortForwardingService               │ │
│ │ • ApplicationInstallationService, LinkOpenerStore          │ │
│ │ • BookingService, DeviceLifecycleService                   │ │
│ └────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────┘
```

Cihaz container'ında bulunmayan bir bağımlılık global container'dan gelir. `@deviceConnectionRequired()` dekoratörü yalnızca cihaz bağlantısı isteyen bir servisi işaretler; bu işareti hiçbir şey denetlemez.

### 5.5 API Katmanı

```
ui/src/api/
├── mercury-api/                 ← REST API (/api/v1)
│   ├── mercury-api-client.ts    ← Axios instance + interceptor'lar
│   ├── routes.ts                ← Endpoint yol tanımları
│   ├── index.ts                 ← API fonksiyonları (getListDevices, getGroups, vb.)
│   └── types.ts                 ← İstek/cevap tipleri
├── mercury/                     ← Dosya yükleme ve indirme (/s/)
│   ├── mercury-client.ts        ← Axios instance + interceptor'lar
│   ├── routes.ts                ← Endpoint yol tanımları
│   ├── index.ts                 ← API fonksiyonları (uploadFile, getManifest, vb.)
│   └── types.ts                 ← İstek/cevap tipleri
├── auth/
│   ├── auth-client.ts           ← Auth API istekleri
│   ├── routes.ts                ← Auth endpoint'leri
│   ├── index.ts                 ← Giriş sayfalarının API fonksiyonları
│   └── types.ts                 ← İstek/cevap tipleri
├── socket.ts                    ← Socket.IO istemci konfigürasyonu
└── interceptors.ts              ← Token ekleme, 401'de oturumu kapatma, hata çıkarma
```

**Interceptor Zinciri:**
1. **Request:** `attachTokenOnRequest` → JWT token'ı header'a ekler
2. **Response (hata):** `logoutOnErrorResponse` → 401'de kullanıcının oturumunu kapatır
3. **Response (hata):** `extractMessageOnErrorResponse` → Hata mesajını toast'a gönderir

**API tipleri:** API'nin TypeScript tipleri `src/generated/types/` altındadır. Orval onları backend'in OpenAPI spec'inden (`lib/units/api/swagger/api_v1.yaml`) üretebilir, ama tipler elle güncellenir: yeni bir üretim pek çok dosyayı değiştirir.

### 5.6 Bileşen Organizasyonu

```
ui/src/components/
├── app/                         ← Ana uygulama kabuğu
│   ├── app.tsx                  ← Router entegrasyonu
│   └── app-router/              ← Route tanımları + auth guard
│
├── layouts/
│   └── main-layout.tsx          ← Her sayfanın çerçevesi
│
├── shell/                       ← Kenar menü, sayfa başlığı, kullanıcı menüsü, bildirimler
│
├── views/ (Sayfa Bileşenleri)
│   ├── devices-page/            ← Cihaz listesi + istatistik
│   ├── control-page/            ← Uzaktan kontrol (ekran + cihaz sekmeleri)
│   ├── builds-page/             ← Test koşumları
│   ├── usage-page/              ← Cihaz kullanımı
│   ├── logs-page/               ← Mercury'nin uyarı ve hataları
│   ├── settings-page/           ← Ayarlar
│   ├── groups-page/             ← Ayarlardaki gruplara yönlendirir
│   ├── appium-page/             ← Appium endpoint
│   ├── mcp-page/                ← MCP for AI agents
│   └── auth/                    ← Giriş sayfaları (LDAP, Mock)
│
├── ui/ (Ortak Bileşenler)
│   ├── device/device-screen/    ← Cihazın canlı ekranı
│   ├── settings-tabs/           ← General, Keys, Groups, Teams, Users, Devices, Shell sekmeleri
│   └── modals/                  ← Modal diyaloglar
│
├── ds/ (Temel Bileşenler)       ← Buton, alan, menü, modal, popover, spinner ve diğerleri
│
└── lib/ (Altyapı Bileşenleri)
    ├── conditional-render/      ← Koşullu render
    ├── error-fallback/          ← Hata sınır bileşeni
    └── error-toast/             ← Genel hata bildirimi
```

### 5.7 Uluslararasılaştırma (i18n)

- **Desteklenen Diller:** İngilizce (en), Türkçe (tr)
- **Kütüphane:** i18next + react-i18next + i18next-browser-languagedetector
- **Çeviri Yükleme:** HTTP backend ile `/locales/{lang}/translation.json` dosyalarından
- **Dil Algılama Sırası:** localStorage → cookie → varsayılan (en)

---

## 6. Cihaz Yaşam Döngüsü

### 6.1 Android Cihaz Akışı

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ ADB sunucusu                                                                   │
│ Cihazı listeler: USB ya da `adb connect` sonrasında ağ                         │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Provider                                                                       │
│ ADBObserver, ADB sunucusuna 3 saniyede bir sorar ve cihazı bulur               │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceIntroductionMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ Cihazı veritabanına kaydeder (present: true, ready: false)                     │
│ Mesajı reaper da duyar ve artık cihazın heartbeat'lerini izler                 │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceRegisteredMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Provider                                                                       │
│ fork(): cihaz için bir worker, kendine ait iki portla (ResourcePool)           │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Device Worker (Android)                                                        │
│ Pluginlerini yükler (syrup dependency injection), aralarında:                  │
│ • heartbeat   10 saniyede bir heartbeat gönderir                               │
│ • stream      Ekran: scrcpy H.264, yedeği minicap MJPEG                        │
│ • touch       Minitouch girdi simülasyonu                                      │
│ • service     STF Service APK yönetimi                                         │
│ • shell       ADB shell erişimi                                                │
│ • install     APK yükleme/kaldırma                                             │
│ • logcat      Log streaming                                                    │
│ • connect     Cihaz ayrılmışken uzak ADB adresi                                │
│ • forward     Port forwarding                                                  │
│ • group       Sahiplik: aynı anda tek kullanıcı                                │
│ • solo        Cihazın kanalı; hazır olduğunu bildirir                          │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceReadyMessage (tüm pluginler yüklendi)
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ ready: true. Cihaz KULLANIMA HAZIR                                             │
└────────────────────────────────────────────────────────────────────────────────┘
```

### 6.2 iOS Cihaz Akışı

```
┌────────────────────────┐  ┌────────────────────────┐  ┌────────────────────────┐
│        usbmuxd         │  │         simctl         │  │       devicectl        │
│ USB'deki iPhone, iPad  │  │   açık simülatörler    │  │ eşleşmiş Apple TV'ler  │
└───────────┬────────────┘  └───────────┬────────────┘  └───────────┬────────────┘
            │                           │                           │
            ▼                           ▼                           ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ iOS Provider                                                                   │
│ Mac'te, Docker dışında çalışır. WebDriverAgent'ın portlarını yönlendirir       │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceIosIntroductionMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ Android'deki gibi cihazı kaydeder ve yanıt verir                               │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceRegisteredMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ iOS Provider                                                                   │
│ fork(): cihaz için bir worker. Worker sürümü okur ve yolunu seçer:             │
└──────────────────┬─────────────────────────────────────────┬───────────────────┘
                   │                                         │
                   ▼                                         ▼
┌──────────────────────────────────────┐  ┌──────────────────────────────────────┐
│ Yerel worker                         │  │ WebDriverAgent worker'ı              │
│ iOS ve tvOS 27+, iOS simülatörleri   │  │ 27 altı, tvOS simülatörleri          │
│                                      │  │ ve sürümü okunamayanlar              │
│ native      dokunma, tuşlar          │  │ wda         dokunma, tuşlar          │
│ stream      H.264 ekran              │  │ wdaStream   MJPEG'den çevrilen H.264 │
│ simulator   iPhone Duo'yu katlar     │  │                                      │
└──────────────────┬───────────────────┘  └──────────────────┬───────────────────┘
                   ▼                                         ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ İki worker'ın ortak pluginleri                                                 │
│ heartbeat, solo, info, connect, group, storage, devicelog, install, reboot,    │
│ clipboard, filesystem                                                          │
│ DeviceReadyMessage: cihaz KULLANIMA HAZIR                                      │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **RemoteXPC tüneli:** iOS 27 ve sonrasındaki iPhone ve iPad'lerin ekranı ile donanım tuşları, tvOS 27 ve sonrasındaki Apple TV'lerin ise ekranı ve bütün girdileri bir RemoteXPC tünelinden geçer. Tüneli `com.mercury.ios-tunnel` LaunchDaemon'ı açık tutar; root olarak çalışır. Bu iPhone ve iPad'lerde dokunma ve yazma tünelden geçmez; dokunma yardımcısı (`fastinput-helper`) üzerinden gider.
- **Yerel worker'da WebDriverAgent:** Worker onu yalnızca bir test ya da Inspector için, iPhone ve iPad'de ayrıca bir sistem uyarısını okuyup yanıtlamak için (**Alerts** tuşu) başlatır. Diğer worker'da sürekli çalışır.
- **Hangi cihaz hangi yolu kullanır:** [iOS cihazlar](./ios-setup.md#cihaz-hangi-yolu-kullanır) rehberindeki tabloya bakın.

### 6.3 Ekran Streaming Mimarisi

```
┌────────────────────┐ ┌────────────────────┐ ┌────────────────────┐ ┌────────────────────┐
│      Android       │ │   iOS, tvOS 27+    │ │      27 altı       │ │   iOS simülatörü   │
│   scrcpy: H.264    │ │  RemoteXPC tüneli  │ │  WebDriverAgent:   │ │     Meta idb:      │
│   minicap: MJPEG   │ │   üzerinden HEVC   │ │       MJPEG        │ │       H.264        │
└─────────┬──────────┘ └─────────┬──────────┘ └─────────┬──────────┘ └─────────┬──────────┘
          │                      │ H.264'e              │ H.264'e              │
          ▼                      ▼                      ▼                      ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ Device Worker Process                                                                   │
│ Cihaza ait portta WebSocket sunucusu, WebRTC göndericisi                                │
└─────────┬───────────────────────────────────────────────────────────────┬───────────────┘
          │ WebSocket: H.264 ya da MJPEG ve WebRTC'nin kurulması          │
          ▼                                                               │
┌──────────────────────────────────────────────────────────────┐          │ WebRTC
│ Nginx (WebSocket Proxy)                                      │          │ H.264, UDP
│                                                              │          │
│ /d/mercury-provider/<port>/      →  provider:port            │          │ Android
│ /d/mercury-ios-provider/<port>/  →  Mac:port                 │          │ 13000-13100
└─────────┬────────────────────────────────────────────────────┘          │ iOS, tvOS
          │ WSS                                                           │ 13101-13200
          ▼                                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ Tarayıcı (DeviceScreenStore)                                                            │
│                                                                                         │
│ WebRTC                →  <video>                                                        │
│ WebSocket ile H.264   →  VideoDecoder  →  <canvas>                                      │
│ WebSocket ile MJPEG   →  createImageBitmap  →  <canvas>                                 │
│                                                                                         │
│ Yeniden bağlanma: 3 sn, 6 sn, sonra 12 sn arayla; 6 denemeden sonra bırakır             │
│ Tarayıcı sekmesi gizliyken yayın durur                                                  │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Kim izleyebilir:** WebSocket yalnızca cihazı elinde tutan kullanıcıyı kabul eder. Cihazı bir test kullanıyorsa oturum açmış herkes izleyebilir.
- **Sayfa hangi yolu seçer:** Android'de WebRTC ile başlar; olmazsa WebSocket üzerinden H.264'e, sonra MJPEG'e geçer. Apple cihazlarda WebSocket üzerinden H.264 ile başlar. Yerel worker'da MJPEG yoktur.
- **USB yansıtma:** iOS 27 altında `IOS_SCREEN_CAPTURE_MODE=auto` ya da `avcapture`, görüntüyü USB ekran yansıtmadan alır (CoreMediaIO, deneysel).
- **LG TV ve Roku** tek tek kareler gönderir, Samsung TV ise görüntü göndermez, bkz. [6.5](#65-simülatörler-ve-tvler). [Görüntü akışı](./streaming.md#türkçe) rehberi yayınları ve ayarlarını anlatır.

### 6.4 Reaper (Temizleyici) Mekanizması

Reaper, cihaz sağlığını **TTLSet** veri yapısı ile izler:

```
Heartbeat Akışı:
  Worker → DeviceHeartbeatMessage → Processor → Reaper: TTLSet.bump(serial)
                                     │
                              30s Timer Reset
                                     │
                  ┌──────────────────┴──────────────────┐
                  │                                     │
           Timer Reset OK                        Timer Expired!
          (cihaz sağlıklı)                     (heartbeat kesildi)
                  │                                     │
                  ▼                                     ▼
             Devam et...                       DeviceAbsentMessage
                                                        │
                                                        ▼
                                                 Processor yazar
                                           present: false, owner: null
                                         ve kullanım oturumunu bitirir.
                                          Açık sayfalara haber verilir.
```

Bir cihaz çıkarılınca provider'ı, reaper'ı beklemeden `DeviceAbsentMessage` gönderir.

Sonrasında olanlar:

- **Cihazdan yeniden haber gelirse:** `DevicePresentMessage` cihaz worker'ına da gider; worker cihazı kimin kullandığını ve kimin ayırdığını bildirir. Açık sayfa kendiliğinden devam eder.
- **10 dakika sonra:** cihaz veritabanından silinir; ona bir ad, yer, Storage ID, not, port ya da kendi grubu verilmişse silinmez.
- **Silinmiş bir cihazdan haber gelirse:** Processor worker'a `DeleteDevice` gönderir. Worker kapanır, provider cihazı yeniden kaydeder.

### 6.5 Simülatörler ve TV'ler

| Cihaz | Worker | Mercury onu nasıl bulur | Ekran | Rehber |
|-------|--------|-------------------------|-------|--------|
| Android TV | `device` | ADB: USB ya da `MERCURY_ADB_NETWORK_DEVICES` içindeki adres | Canlı, Android telefon gibi | [Android TV](./android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı) |
| iOS simülatörü | `ios-device` | `simctl`, Mac'te açıksa ve `IOS_ALLOW_SIMULATORS` izin veriyorsa | Canlı, Meta idb üzerinden | [Simülatörler](./ios-setup.md#simülatörler-ve-iphone-duo) |
| Apple TV | `ios-device` | Mac ile eşleşmiş ve `IOS_APPLE_TVS` içinde yazılı | Canlı; tvOS 27 ve sonrasında RemoteXPC tüneli, altında WebDriverAgent üzerinden | [Apple TV](./apple-tv.md#türkçe) |
| Samsung TV | `tizen-device` | `mercury samsung-tv ADDRESS` ile başlatılır | Yok | [Samsung TV](./smart-tv-tizen.md#türkçe) |
| LG TV | `tv-device` | `MERCURY_LG_TVS` içindeki adres | Tek tek kareler | [LG TV ve Roku](./lg-roku.md#türkçe) |
| Roku | `tv-device` | `MERCURY_ROKUS` içindeki adres | Mercury'den yüklenen uygulamanın tek tek kareleri | [LG TV ve Roku](./lg-roku.md#türkçe) |

`tv-device` worker'larını provider, Android cihazlarınkilerin yanında başlatır. `tizen-device` worker'ının provider'ı yoktur: kendini kendisi tanıtır ve komut çalıştığı sürece çalışır.

---

## 7. Altyapı ve Deployment

### 7.1 Docker Compose Topolojisi

`docker-compose-macos.yaml` içindeki konteynerler Docker'da, geri kalan her şey doğrudan Mac'te çalışır. Diyagramda konteyner adlarının `mercury-` öneki yazılmamıştır:

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│                          Docker (docker-compose-macos.yaml)                          │
│                                                                                      │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │         nginx          │   │         mongo          │   │       mongosetup       │ │
│ │        80, 443         │   │         27017          │   │    bir kez çalışır     │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │          ssl           │   │        migrate         │   │          app           │ │
│ │    bir kez çalışır     │   │    bir kez çalışır     │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │          auth          │   │          api           │   │       websocket        │ │
│ │          3000          │   │          3000          │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │       processor        │   │         reaper         │   │   api-groups-engine    │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │      triproxy-app      │   │      triproxy-dev      │   │      storage-temp      │ │
│ │    7150, 7160, 7170    │   │    7250, 7260, 7270    │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │   storage-plugin-apk   │   │  storage-plugin-image  │   │        provider        │ │
│ │          3000          │   │          3000          │   │    12010-12100 TCP     │ │
│ │                        │   │                        │   │    13000-13100 UDP     │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────────────────┐
│                                      macOS Host                                      │
│ ADB sunucusu         :5037         Provider, Android cihazlara buradan ulaşır        │
│ iOS provider         LaunchAgent   Apple cihazların worker'larını başlatır           │
│ RemoteXPC tüneli     LaunchDaemon  iOS ve tvOS 27 ve sonrası için                    │
│ Appium               LaunchAgent   Testler ve Inspector, 127.0.0.1:4723              │
│ Samsung TV worker'ı  Terminal      İsteğe bağlı                                      │
│ Araçlar                            Xcode, WebDriverAgent, libimobiledevice, Meta idb │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

`mercury ios-auto` iOS provider'ı, tüneli ve Appium'u kurar; `mercury appium` yalnızca Appium'u kurar. `mercury samsung-tv ADDRESS` tek bir Samsung TV'nin worker'ını çalıştırır. Bkz. [iOS cihazlar](./ios-setup.md#türkçe) ve [Servis logları](./docker-logs.md#servislere-genel-bakış).

#### Başlatma Sırası (Dependency Chain)

```
MongoDB → MongoSetup (RS init) → Migrate (şema)
    → Tüm servisler paralel başlar, reaper processor'dan sonra
    → Nginx (app, auth, api, websocket, provider ve depolama servislerinden sonra)
SSL sertifika üretimi hiçbir şeye bağımlı değildir; Nginx onun bitmesini bekler
```

### 7.2 Nginx Reverse Proxy

| Route Pattern | Hedef | Açıklama |
|---------------|-------|----------|
| `/` | mercury-app:3000 | React SPA |
| `/auth/*` | mercury-auth:3000 | Auth sayfaları |
| `/api/*` | mercury-api:3000 | REST API, MCP |
| `/socket.io/*` | mercury-websocket:3000 | Socket.IO |
| `/s/image/*` | mercury-storage-plugin-image:3000 | Ekran görüntüleri |
| `/s/apk/*` | mercury-storage-plugin-apk:3000 | Yüklenen APK'lar |
| `/s/*` | mercury-storage-temp:3000 | Diğer yüklemeler ve indirmeler |
| `/d/mercury-provider/<port>/*` | provider:port | Android cihazların, LG TV'lerin ve Roku'ların ekranları |
| `/d/mercury-ios-provider*/<port>/*` | host:port | Apple cihazların ekranları, Samsung TV'nin bağlantısı |
| `/appium/*`, `/inspector` | host:4723 | Appium sunucusu ve Inspector |
| `/mercury.crt` | — | Bilgisayarların güvenilir olarak ekleyebileceği sertifika |

80 ve 443 portları aynı route'ları sunar; 80 portu yönlendirme yapmaz. Mercury başlarken Nginx bir bekleme sayfası gösterir.

**Performans Ayarları:**
- Gzip sıkıştırma etkin
- TCP optimizasyonları (nodelay, nopush, sendfile)
- Upload: 1024MB max body, `/s/` altında 2048MB (`storage-temp` en fazla 1 GB'lık dosya kabul eder)
- WebSocket timeout: 600s
- Cihaz ekranları ve Appium için buffering devre dışı (gerçek zamanlı streaming)

### 7.3 SSL/TLS

- **Otomatik self-signed sertifika** üretimi: `mercury-ssl` servisi `MERCURY_DOMAIN` için `scripts/generate-ssl.sh` betiğini (OpenSSL) çalıştırır. Sertifika on yıl geçerlidir; başka bir domain için yenisi üretilir
- TLSv1.2 ve TLSv1.3 desteği
- Sertifikalar Docker volume (`certs`) üzerinden Nginx'e bağlanır

### 7.4 Ağ Topolojisi

- **Docker bridge ağı:** `mercury` — `mercury-ssl` dışında tüm konteynerler bu ağ üzerinde
- **Host erişimi:** `host.docker.internal` ile konteynerden host'a
- **iOS provider:** Host üzerinde çalışır, Docker dışında (`host-gateway`)

| Port | Kime açık | Kullanan |
|------|-----------|----------|
| 80, 443 | Ağ | Nginx |
| 12010-12100 | Ağ | Android cihazlar: uzak adres ve ekran WebSocket'i; LG TV'ler ve Roku'lar: ekran WebSocket'i |
| 13000-13100 UDP | Ağ | Android cihazların WebRTC videosu |
| 13101-13200 UDP | Ağ | Apple cihazların WebRTC videosu |
| 28100-28300 | Ağ; Apple TV'lerde yalnızca Mac | iOS provider: cihazlardaki WebDriverAgent'ın yönlendirilen portları |
| 28300-28500 | Ağ | iOS provider: cihazın uzak adresi (WebDriverAgent) |
| 28500-28700 | Ağ | iOS provider: ekran WebSocket'i |
| 28700 ve üstü | Ağ | Samsung TV worker'ları, TV başına üç port |
| 4723 | Yalnızca Mac | Appium |
| 5037 | Yalnızca Mac | ADB sunucusu; `MERCURY_ADB_DOCKER_ACCESS=true` onu ağa açar |
| 7100 | Yalnızca Mac | Mac'teki worker'lar için `mercury-storage-temp` |
| 7150, 7160, 7170 | Yalnızca Mac | ZeroMQ, app tarafı |
| 7250, 7260, 7270 | Yalnızca Mac | ZeroMQ, cihaz tarafı |
| 27017 | Yalnızca Mac | MongoDB |
| 42314, 42315 | Yalnızca Mac | RemoteXPC tüneli |

Bir Mac'in bütün Apple cihazlarını tek iOS provider sunar. `IOS_PROVIDER_SHARD` başka bir sayı olursa 28100-28700 portları, sayı başına 1000 yukarı kayar ([sharding](./parallel-execution.md#4-ios-sharding-aynı-hostta-çoklu-provider)).

---

## 8. Wire Protokolü (Mesaj Tipleri)

Mesaj tipleri Protocol Buffers ile `lib/wire/wire.proto` dosyasında tanımlıdır. En önemlileri aşağıdadır; "Sayfalar", arayüzün açık sayfalarıdır ve mesajı `websocket` servisi üzerinden alır.

### Cihaz Yaşam Döngüsü Mesajları

| Mesaj | Yön | Açıklama |
|-------|-----|----------|
| `DeviceIntroductionMessage` | Provider → Processor → Reaper, Sayfalar | Yeni cihaz kaydı; provider'ı olmayan worker kendisi gönderir |
| `DeviceIosIntroductionMessage` | iOS Provider → Processor → Reaper | iOS cihaz kaydı |
| `DeviceRegisteredMessage` | Processor → Provider | Cihaz veritabanında; worker'ı başlayabilir |
| `DevicePresentMessage` | Reaper → Processor → Sayfalar, Device | Cihaz mevcut; cihaz, kullanıcısını ve rezervasyonunu bildirir |
| `DeviceAbsentMessage` | Reaper, Provider ya da Device → Processor → Reaper, Sayfalar | Cihaz kayıp |
| `DeviceReadyMessage` | Device → Processor → Sayfalar | Cihaz kullanıma hazır |
| `DeviceStatusMessage` | Provider ya da Device → Processor → Sayfalar | Durum güncelleme, örneğin çevrimiçi, hazırlanıyor ya da yetkisiz |
| `DeviceHeartbeatMessage` | Device → Processor → Reaper | Heartbeat sinyali; worker'ı olmayan cihaz için provider gönderir |
| `DeleteDevice` | Reaper → Processor | Uzun süredir görünmeyen cihazı sil |
| `DeleteDevice` | Processor → Device | Veritabanı bu cihazı tanımıyor; yeniden kaydol |

### Kullanıcı & Grup Mesajları

| Mesaj | Açıklama |
|-------|----------|
| `UserChangeMessage` | Kullanıcı verisi değişikliği |
| `GroupChangeMessage` | Grup verisi değişikliği |
| `GroupMessage` | Cihaza istek: kendini bu kullanıcıya ayır |
| `UngroupMessage` | Cihaza istek: kendini serbest bırak |
| `JoinGroupMessage` | Cihazın bir kullanıcısı var |
| `LeaveGroupMessage` | Kullanıcı cihazdan ayrıldı |
| `JoinGroupByAdbFingerprintMessage` | Tanınmayan ADB anahtarlı bir bilgisayar bağlanıyor; Mercury anahtarın kullanıcısını arar |

### Olay Mesajları

| Mesaj | Açıklama |
|-------|----------|
| `AirplaneModeEvent` | Uçak modu değişikliği |
| `BatteryEvent` | Pil durumu |
| `RotationEvent` | Ekran döndürme |
| `ConnectStartedMessage` | Uzak bağlantı başladı |
| `ConnectStoppedMessage` | Uzak bağlantı durdu |
| `TransactionProgressMessage` | İşlem ilerlemesi |
| `TransactionDoneMessage` | İşlem tamamlandı |

### İşlem Mesajları

| Mesaj | Açıklama |
|-------|----------|
| `InstallMessage` | Uygulama yükleme |
| `UninstallMessage` | Uygulama kaldırma |
| `ShellCommandMessage` | Shell komutu çalıştırma |
| `ForwardCreateMessage` | Port forward oluşturma |
| `ScreenCaptureMessage` | Ekran görüntüsü alma |

---

## 9. Dizin Yapısı

```
mercury-farm/
│
├── bin/                             # CLI giriş noktaları
│   ├── mercury.mjs                  # Ana CLI (tsx runner)
│   └── mercury-compat.mjs           # Uyumluluk katmanı
│
├── lib/                             # Backend kaynak kodu
│   ├── cli/                         # CLI komut tanımları
│   │   ├── index.js                 # Yargs ana yapılandırma
│   │   ├── api/                     # API sunucu komutu
│   │   ├── app/                     # Frontend sunucu komutu
│   │   ├── auth-mock/               # Mock auth komutu
│   │   ├── auth-ldap/               # LDAP auth komutu
│   │   ├── auth-oauth2/             # OAuth2 auth komutu
│   │   ├── auth-openid/             # OpenID auth komutu
│   │   ├── auth-saml2/              # SAML2 auth komutu
│   │   ├── device/                  # Android device komutu
│   │   ├── ios-device/              # iOS device komutu
│   │   ├── ios-provider/            # iOS provider komutu
│   │   ├── provider/                # Android provider komutu
│   │   ├── processor/               # Mesaj işleyici komutu
│   │   ├── reaper/                  # Heartbeat izleyici komutu
│   │   ├── triproxy/                # ZMQ proxy komutu
│   │   ├── websocket/               # WebSocket sunucu komutu
│   │   ├── groups-engine/           # Grup motoru komutu
│   │   ├── storage-plugin-apk/      # APK depolama komutu
│   │   ├── storage-plugin-image/    # Görüntü depolama komutu
│   │   ├── storage-s3/              # S3 depolama komutu
│   │   ├── storage-temp/            # Geçici depolama komutu
│   │   ├── migrate/                 # DB göçü komutu
│   │   ├── migrate-to-mongo/        # RethinkDB → Mongo göçü
│   │   ├── doctor/                  # Sistem sağlık denetimi
│   │   ├── generate-fake-device/    # Test cihaz üretici
│   │   ├── generate-fake-user/      # Test kullanıcı üretici
│   │   ├── generate-fake-group/     # Test grup üretici
│   │   ├── generate-service-user/   # Servis hesabı üretici
│   │   ├── local/                   # Yerel geliştirme: her birimi ayrı süreçte başlatır
│   │   ├── log-mongodb/             # MongoDB log yazıcı
│   │   ├── poorxy/                  # Geliştirme proxy'si
│   │   ├── tizen-device/            # Samsung (Tizen) TV komutu
│   │   ├── tv-device/               # LG TV ve Roku komutu
│   │   └── vnc-device/              # VNC cihaz komutu
│   │
│   ├── units/                       # Servis iş mantığı
│   │   ├── api/                     # REST API (Express + Swagger)
│   │   │   ├── controllers/         # Endpoint handler'ları
│   │   │   ├── paths/               # Route tanımları
│   │   │   ├── swagger/             # OpenAPI spesifikasyonu
│   │   │   ├── helpers/             # Yardımcı fonksiyonlar
│   │   │   └── mcp.js               # MCP endpoint'i ve tool'ları
│   │   ├── app/                     # SPA sunucusu
│   │   ├── auth/                    # Auth stratejileri
│   │   │   ├── mock.js              # Mock auth
│   │   │   ├── ldap.js              # LDAP auth
│   │   │   ├── oauth2/              # OAuth2 auth
│   │   │   ├── openid.js            # OpenID auth
│   │   │   └── saml2.js             # SAML2 auth
│   │   ├── base-device/             # Temel cihaz fonksiyonları
│   │   │   ├── plugins/             # Ortak pluginler (heartbeat, group, solo)
│   │   │   └── support/             # ZMQ push/router/connector
│   │   ├── device/                  # Android cihaz
│   │   │   ├── plugins/             # Android worker pluginleri (screen, touch, shell, vb.)
│   │   │   └── resources/           # Cihazda çalışan programlar (scrcpy, minicap, vb.)
│   │   ├── ios-device/              # iOS cihaz
│   │   │   └── plugins/             # native, WDA, screen, install, clipboard, simulator, vb.
│   │   ├── tizen-device/            # Tizen TV cihaz
│   │   ├── tv-device/               # LG TV ve Roku
│   │   ├── vnc-device/              # VNC cihaz
│   │   ├── provider/                # Android cihaz sağlayıcı
│   │   │   ├── ADBObserver.ts       # ADB bağlantı izleyici
│   │   │   ├── network-devices.ts   # Ağ üzerindeki Android cihazlar
│   │   │   └── tvs.js               # LG TV ve Roku'ları bulur, worker'larını başlatır
│   │   ├── ios-provider/            # iOS cihaz sağlayıcı
│   │   ├── processor/               # Merkezi mesaj yönlendirici
│   │   ├── triproxy/                # ZeroMQ mesaj proxy'si
│   │   ├── websocket/               # Socket.IO sunucusu
│   │   ├── groups-engine/           # Grupların cihaz listelerini doğru tutar
│   │   ├── reaper/                  # Heartbeat izleyici
│   │   ├── storage/                 # Depolama servisleri
│   │   ├── poorxy/                  # Geliştirme proxy'si
│   │   ├── ratelimit/               # HTTP servislerinin istek sınırı
│   │   └── log/                     # Loglama birimi
│   │
│   ├── db/                          # Veritabanı katmanı
│   │   ├── index.ts                 # Bağlantı + ZMQ soketleri
│   │   ├── api.ts                   # Birleşik model API
│   │   ├── setup.ts                 # Koleksiyon/index oluşturma
│   │   ├── tables.ts                # Koleksiyon tanımları
│   │   ├── models/                  # Veri modelleri
│   │   └── handlers/                # Grup ve kullanıcı değişiklikleri, rezervasyon zamanlayıcısı
│   │
│   ├── wire/                        # Mesaj protokolü
│   │   ├── wire.proto               # Protocol Buffer tanımları
│   │   ├── wire.ts                  # wire.proto'dan üretilir (npm run protoc)
│   │   ├── router.ts                # Mesaj yönlendirici
│   │   ├── util.ts                  # Wire protokol yardımcıları
│   │   ├── transmanager.ts          # Yanıt bekleyen istekler
│   │   └── index.ts                 # Mesaj oluşturmanın eski yolu
│   │
│   ├── util/                        # Yardımcı modüller
│   │   ├── logger.ts                # Yapılandırılmış loglama
│   │   ├── zmqutil.js               # ZeroMQ soket fabrikası
│   │   ├── jwtutil.js               # JWT işlemleri
│   │   ├── ProcessManager.ts        # Süreç yönetimi
│   │   ├── lifecycle.ts             # Süreç yaşam döngüsü
│   │   ├── srv.ts                   # DNS SRV çözümleme
│   │   ├── lockutil.js              # Dağıtık kilitleme
│   │   ├── ttlset.ts                # TTL bazlı küme veri yapısı
│   │   └── ...                      # Diğer yardımcı modüller
│   │
│   ├── appium-plugin/               # Appium sunucusunun Mercury plugin'i
│   └── types/                       # TypeScript tip tanımları
│
├── ui/                              # Frontend uygulaması
│   ├── src/
│   │   ├── api/                     # API istemcileri (Axios, Socket.IO)
│   │   ├── components/              # Sayfalar ve bileşenler (5.6)
│   │   ├── config/
│   │   │   ├── i18n/                # Dil yapılandırması
│   │   │   ├── inversify/           # DI konteynerleri
│   │   │   └── queries/             # React Query yapılandırması
│   │   ├── store/                   # MobX store'ları
│   │   ├── services/                # İş mantığı servisleri
│   │   ├── lib/
│   │   │   ├── hooks/               # Özel React hook'ları
│   │   │   ├── theme/               # Açık ve koyu tema
│   │   │   └── utils/               # Yardımcı fonksiyonlar
│   │   ├── roots/                   # Giriş sayfalarının başlangıç noktaları
│   │   ├── types/                   # TypeScript tipleri
│   │   ├── constants/               # Sabitler
│   │   ├── generated/               # API tipleri, elle güncellenir (5.5)
│   │   └── styles/                  # Global stiller
│   ├── auth/                        # Auth HTML sayfaları
│   └── public/                      # Statik dosyalar, çeviriler locales/ altında
│
├── WebDriverAgent/                  # Git'te yoktur; scripts/fetch-wda.sh indirir
│   ├── lib/                         # WDA TypeScript kütüphanesi
│   ├── WebDriverAgentLib/           # Objective-C kütüphanesi
│   ├── WebDriverAgentRunner/        # Xcode test runner
│   └── WebDriverAgent.xcodeproj/    # Xcode projesi
│
├── vendor/                          # Cihazlara yüklenen Android yardımcıları
│   ├── MercuryForward/              # Android cihazlarda port açar
│   └── STFService/                  # Android servis APK
│
├── scripts/                         # Deployment betikleri
│   ├── mercuryctl.sh                # Kurulu bir Mac'teki mercury komutu
│   ├── install.sh                   # Kurulum betiği
│   ├── nginx.conf                   # Nginx yapılandırması
│   ├── variables.env                # Ortam değişkenleri
│   ├── mongo_setup.sh               # MongoDB RS kurulumu
│   ├── generate-ssl.sh              # Self-signed sertifika
│   ├── start-ios-provider.sh        # iOS provider başlatıcı
│   ├── ios-tunnel.sh                # iOS ve tvOS 27 ve sonrası için RemoteXPC tüneli
│   ├── install-appium.sh            # Yönetilen Appium sunucusu
│   ├── start-samsung-tv.sh          # Samsung TV worker'ı başlatıcı
│   └── ...                          # Diğer yardımcı betikler
│
├── test/                            # Backend testleri (node --test) ve kullandıkları sahte servisler (test/fakes)
├── examples/                        # Otomasyon örnekleri (Java, Playwright, Ruby)
├── docs/                            # Dokümantasyon
├── docker-compose-macos.yaml        # Docker Compose tanımı
├── Dockerfile                       # Multi-stage Docker imajı
├── package.json                     # Backend bağımlılıkları
└── tsconfig.json                    # TypeScript yapılandırması
```

`lib/` altındaki her `.ts` dosyasının yanında aynı adla derlenmiş bir `.js` dosyası vardır ve ikisi de git'tedir. `.ts` dosyasını değiştirin, sonra `npm run build` çalıştırın.

---

## 10. Güvenlik Mimarisi

### Kimlik Doğrulama ve Yetkilendirme

| Katman | Mekanizma |
|--------|-----------|
| **API İstekleri** | Girişte alınan JWT ya da erişim token'ı (`Authorization: Bearer` header) |
| **Socket.IO** | El sıkışmada JWT |
| **Ekran Streaming** | WebSocket subprotocol'ü olarak JWT + cihaz sahiplik kontrolü. Cihazı bir test kullanıyorsa oturum açmış herkes izleyebilir |
| **Auth Stratejileri** | Mock, LDAP, OAuth2, OpenID, SAML2 |
| **Rate Limiting** | HTTP servislerinde (API, app, auth, depolama) express-rate-limit |
| **CSRF** | Yalnızca `storage-plugin-apk` ve `storage-plugin-image` servislerinde csurf |
| **Appium** | Ayrı bir girişi yoktur: Mercury'ye ulaşabilen herkes sunucuyu kullanabilir |

### Ağ Güvenliği

| Katman | Mekanizma |
|--------|-----------|
| **TLS** | Nginx'te TLSv1.2 + TLSv1.3 sonlandırma. 80 portu aynı route'ları şifresiz sunar |
| **İç Ağ** | Docker bridge ağı. Konteynerlerden yalnızca Nginx ve Android provider ağa port açar; iOS provider ve Samsung TV worker'ı kendi portlarını Mac'te açar ([7.4](#74-ağ-topolojisi)) |
| **Servisler arası** | ZeroMQ TCP, Docker ağının içinde ve Mac'in kendisinde (`127.0.0.1`) |
| **Proxy** | Cihaz ekranları, Socket.IO ve Appium için istemcinin adresini taşıyan X-Forwarded-For |

### Cihaz Güvenliği

- Bir cihazın aynı anda tek kullanıcısı olur; worker'ı ikincisini reddeder
- `websocket` servisi yalnızca cihazı elinde tutan kullanıcının komutlarını iletir. Admin'ler ayrıca başkasının oturumunu sonlandırabilir ve her Android cihaza shell komutu gönderebilir
- Bir cihaz üzerinde işlem yapan API çağrıları (ayırma, bağlanma, yükleme) ZeroMQ mesajı olarak iletilir; API hiçbir zaman cihazla doğrudan konuşmaz
- Android ve iOS cihazların uzak adresi yalnızca cihaz ayrılmışken açıktır. Kullanıcısı [ADB anahtarı](./android-setup.md#kendi-makinenden-adb-ile-bağlan) kaydetmişse Android cihaz yalnızca bu anahtarları ve Mercury Mac'inin anahtarını kabul eder; hiç anahtar kaydetmemişse anahtarı tanınmayan bir bilgisayar da bağlanabilir. iOS cihazın WebDriverAgent adresi, kimin bağlandığını denetlemez
- Bazı portlar ise cihaz ayrılmamış olsa bile worker çalıştığı sürece ağa açıktır ve kimin bağlandığını denetlemez: iPhone ve iPad'lerin yönlendirilen WebDriverAgent portları (28100-28300; iOS 27 altında WebDriverAgent burada sürekli yanıt verir) ile [Samsung TV'nin](./smart-tv-tizen.md#türkçe) `sdb` portu (28701, ikinci TV için 28704)

### Docker Güvenliği

- Non-root kullanıcı (`mercury-user`) ile konteyner çalıştırma
- Multi-stage build (sadece runtime bağımlılıkları)
- Minimal base image (Debian slim üzerinde Node.js)

---

> **Not:** Bu doküman ile kod çelişirse kod doğrudur.
