# Docker Services and Logs (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

Mercury runs as a set of Docker containers. This page says what each of them
does, which log to read for a problem and what the **Logs** page shows. The iOS
provider, the RemoteXPC tunnel and the Appium server run on the Mac itself, not
in Docker; [Troubleshooting](./troubleshooting.md#start-here) lists their log
files.

### Service overview

| Container | What it does | Log |
|---|---|---|
| **mercury-nginx** | Reverse proxy on ports 80 and 443 with Mercury's HTTPS certificate. Sends pages, sign-in, API calls, files and WebSocket connections to their services, device screens to the Android or iOS provider, and `/appium` and `/inspector` to the Appium server on the Mac. | `docker logs -f mercury-nginx` |
| **mercury-mongo** | MongoDB database with the devices, users, groups, builds, usage and the entries of the **Logs** page. Runs as a replica set. | `docker logs -f mercury-mongo` |
| **mercury-mongosetup** | One-shot. Initializes the MongoDB replica set (`rs.initiate`), then exits. | `docker logs mercury-mongosetup` |
| **mercury-migrate** | One-shot. Creates missing database collections and brings stored data to the current format, then exits. On a new installation it also creates the `Common` group and the admin account. | `docker logs mercury-migrate` |
| **mercury-app** | Web interface. Serves the React application (port 3000, inside Docker only). | `docker logs -f mercury-app` |
| **mercury-auth** | Sign-in service. Runs the method set by `AUTH_MODE`: mock (default), LDAP or SAML, see [Sign-in methods](./authentication.md). | `docker logs -f mercury-auth` |
| **mercury-processor** | Message processor. Passes messages between the app side (`mercury-triproxy-app`) and the device side (`mercury-triproxy-dev`) and saves the state of the devices in the database. | `docker logs -f mercury-processor` |
| **mercury-reaper** | Watches the heartbeats of the devices. A device without one for 30 seconds counts as disconnected. If it stays away for more than ten minutes, it is also deleted from the database, unless it has a name, a note or other data entered in Mercury, or belongs to a group besides `Common`. | `docker logs -f mercury-reaper` |
| **mercury-storage-plugin-apk** | Hands uploaded APKs to the devices and reads their manifest for the interface. Gets the files from `mercury-storage-temp`. | `docker logs -f mercury-storage-plugin-apk` |
| **mercury-storage-plugin-image** | Hands screenshots to the browser, in a smaller size if the page asks for it. Gets the files from `mercury-storage-temp`. | `docker logs -f mercury-storage-plugin-image` |
| **mercury-storage-temp** | Temporary file store. Receives every uploaded app, file and screenshot, turns Android App Bundles (`.aab`) into APKs and keeps the files under `/tmp` for a short time. (port: 7100) | `docker logs -f mercury-storage-temp` |
| **mercury-triproxy-app** | ZeroMQ message broker (app side). Connects the API, WebSocket and groups services with the processor. (ports: 7150, 7160, 7170) | `docker logs -f mercury-triproxy-app` |
| **mercury-triproxy-dev** | ZeroMQ message broker (device side). Connects the Android and iOS providers and the reaper with the processor. (ports: 7250, 7260, 7270) | `docker logs -f mercury-triproxy-dev` |
| **mercury-websocket** | Socket.IO server. Delivers real-time device events (device.change etc.) to the browser and carries the user's commands (touch, keys, install) to the devices. | `docker logs -f mercury-websocket` |
| **mercury-api** | REST API (`/api/v1`) with its Swagger pages, the MCP endpoint and the data of the **Logs** page. Also starts and ends groups at their scheduled time. | `docker logs -f mercury-api` |
| **mercury-api-groups-engine** | Watches device changes in the database. Keeps the device lists of the groups up to date, tells open pages, and ends a session when the device moves to a group its user does not belong to. | `docker logs -f mercury-api-groups-engine` |
| **mercury-provider** | Device provider. Connects to Android devices and Android TVs over ADB (USB or network) and to LG TVs and Rokus over the network. Handles the screen, touch, keys and app installation. (ports: 12010-12100, UDP 13000-13100 for WebRTC) | `docker logs -f mercury-provider` |
| **mercury-ssl** | One-shot. Creates the self-signed HTTPS certificate when there is none or Mercury's address has changed, then exits. | `~/.mercury-farm/mercury logs mercury-ssl` |

The ports of MongoDB, `mercury-storage-temp` and the two message brokers are
open to programs on the Mac only (`127.0.0.1`), for example to the iOS provider.

### Troubleshooting by symptom

Read the logs from left to right. Which log is the *provider log* depends on the
device:

- Android devices, LG TVs and Rokus: `docker logs -f mercury-provider`
- iPhones, iPads and Apple TVs: `~/.mercury-farm-runtime/ios-provider.launchd.out.log`
  on the Mac
- Samsung TVs: the output of `mercury samsung-tv` in its terminal

| Problem | Logs to read |
|---|---|
| Black or frozen screen | Provider log → `mercury-nginx` |
| Device not in the list | Provider log → `mercury-reaper` → `mercury-processor` |
| Cannot sign in | `mercury-auth` → `mercury-nginx` |
| App upload fails | `mercury-storage-temp` → `mercury-storage-plugin-apk` (Android) |
| Screenshot fails | Provider log → `mercury-storage-temp` → `mercury-storage-plugin-image` |
| **No connection to Mercury** on the page, or a WebSocket error in the browser | `mercury-nginx` → `mercury-websocket` |
| A device becomes **Disconnected** by itself | `mercury-reaper` → provider log |
| The interface does not load | `mercury-app` → `mercury-nginx` |
| API errors | `mercury-api` → `mercury-processor` |
| Group or access problems | `mercury-api` → `mercury-api-groups-engine` |
| Database errors | `mercury-mongo` → `mercury-migrate` |

### Useful commands

| Command | What it shows |
|---|---|
| `~/.mercury-farm/mercury status` | The containers that run and their status; a stopped one is not listed |
| `~/.mercury-farm/mercury logs` | The logs of all services as they come in; **Ctrl+C** ends it |
| `docker logs --tail 100 mercury-websocket` | The last 100 lines of one service |
| `docker logs --since 5m mercury-provider` | The logs of one service from the last 5 minutes |

`mercury logs` also takes the name of one service, for example
`~/.mercury-farm/mercury logs mercury-api`. The names are those of the
containers above, except for the proxy: its service is called `nginx`.

### The Logs page

Admins open **Logs** in the sidebar (`https://<MERCURY_DOMAIN>/log`). The page
shows warnings, errors and fatal events of the processor, API and WebSocket
services, of the device workers and of Mercury's device plug-ins, for example a
device that disconnected or a worker that failed. Information and debug entries
are not stored.

A fatal worker exit does not mean that the phone or an app crashed. The page
does not start Logcat or iOS syslog streams, import Docker logs or collect crash
reports of the operating system.

- Choose **Last hour**, **Last 24 hours** or **Last 7 days**. Click a level, a
  serial or a source to see only its entries. Click an entry for its details.
- To type a filter, fill in **Search messages** (any part of the message),
  **Device serial** or **Service tag** (the complete value) and click **Apply**.
- The counts and the chart cover the whole time range and the serial, source and
  search filters, not only the level or page shown. The list shows 100 entries
  per page; **Download page** saves the page shown as JSON. The first page
  refreshes every five seconds.
- **Clear all logs** deletes every stored entry, not only those the filters show.
- Each service buffers up to 250 entries per five-second batch. Warnings stop at
  150, so the last 100 slots stay free for errors and fatal events. Overload can
  drop events, and events not written yet may be lost when a process exits.
- MongoDB expires records after seven days. The API trims older records above
  150,000 about once per minute. The disk space used depends on message sizes,
  indexes and storage overhead.
- Lines that seem to hold a password, a token or another secret are stored as
  `[redacted]`. Treat exports as sensitive all the same.

The API checks the current account on every request. Mock login accepts an email
without proof, so use another [sign-in method](./authentication.md) on shared
networks.

---

## Türkçe

Mercury bir dizi Docker container'ı olarak çalışır. Bu sayfa her birinin ne
yaptığını, hangi sorunda hangi loga bakılacağını ve **Logs** sayfasının ne
gösterdiğini anlatır. iOS provider, RemoteXPC tüneli ve Appium sunucusu Docker'da
değil doğrudan Mac'te çalışır; log dosyaları
[Sorun giderme](./troubleshooting.md#buradan-başlayın) rehberinde listelenir.

### Servislere genel bakış

| Container | Ne yapar | Log |
|---|---|---|
| **mercury-nginx** | Mercury'nin HTTPS sertifikasıyla 80 ve 443 portlarını dinleyen reverse proxy. Sayfaları, girişi, API çağrılarını, dosyaları ve WebSocket bağlantılarını ilgili servislere, cihaz ekranlarını Android ya da iOS provider'a, `/appium` ve `/inspector` isteklerini Mac'teki Appium sunucusuna yönlendirir. | `docker logs -f mercury-nginx` |
| **mercury-mongo** | MongoDB veritabanı. Cihazları, kullanıcıları, grupları, build'leri, kullanım verilerini ve **Logs** sayfasındaki kayıtları saklar. Replica set olarak çalışır. | `docker logs -f mercury-mongo` |
| **mercury-mongosetup** | Tek seferlik çalışır. MongoDB replica set'ini başlatır (`rs.initiate`), sonra kapanır. | `docker logs mercury-mongosetup` |
| **mercury-migrate** | Tek seferlik çalışır. Eksik veritabanı koleksiyonlarını oluşturur ve kayıtlı verileri güncel biçime getirir, sonra kapanır. Yeni kurulumda `Common` grubunu ve admin hesabını da oluşturur. | `docker logs mercury-migrate` |
| **mercury-app** | Web arayüzü. React uygulamasını sunar (port 3000, yalnızca Docker içinde). | `docker logs -f mercury-app` |
| **mercury-auth** | Giriş servisi. `AUTH_MODE` ile seçilen yöntemi çalıştırır: mock (varsayılan), LDAP veya SAML, bkz. [Giriş yöntemleri](./authentication.md#türkçe). | `docker logs -f mercury-auth` |
| **mercury-processor** | Mesaj işlemci. App tarafı (`mercury-triproxy-app`) ile cihaz tarafı (`mercury-triproxy-dev`) arasındaki mesajları iletir ve cihazların durumunu veritabanına kaydeder. | `docker logs -f mercury-processor` |
| **mercury-reaper** | Cihazların heartbeat'lerini izler. 30 saniye boyunca heartbeat göndermeyen cihazın bağlantısı kesilmiş sayılır. On dakikadan uzun süre geri gelmeyen cihaz veritabanından da silinir; adı, notu ya da Mercury'de girilmiş başka bir bilgisi olan veya `Common` dışında bir gruba ait olan cihazlar kalır. | `docker logs -f mercury-reaper` |
| **mercury-storage-plugin-apk** | Yüklenen APK'ları cihazlara verir ve manifest'lerini arayüz için okur. Dosyaları `mercury-storage-temp`'ten alır. | `docker logs -f mercury-storage-plugin-apk` |
| **mercury-storage-plugin-image** | Ekran görüntülerini tarayıcıya verir, sayfa isterse küçültür. Dosyaları `mercury-storage-temp`'ten alır. | `docker logs -f mercury-storage-plugin-image` |
| **mercury-storage-temp** | Geçici dosya deposu. Yüklenen her uygulamayı, dosyayı ve ekran görüntüsünü alır, Android App Bundle'ları (`.aab`) APK'ya çevirir ve dosyaları kısa bir süre `/tmp` altında tutar. (port: 7100) | `docker logs -f mercury-storage-temp` |
| **mercury-triproxy-app** | ZeroMQ mesaj broker'ı (app tarafı). API, WebSocket ve grup servislerini processor'a bağlar. (portlar: 7150, 7160, 7170) | `docker logs -f mercury-triproxy-app` |
| **mercury-triproxy-dev** | ZeroMQ mesaj broker'ı (cihaz tarafı). Android ve iOS provider'ları ile reaper'ı processor'a bağlar. (portlar: 7250, 7260, 7270) | `docker logs -f mercury-triproxy-dev` |
| **mercury-websocket** | Socket.IO sunucusu. Tarayıcıya gerçek zamanlı cihaz olaylarını (device.change vb.) iletir, kullanıcının komutlarını (dokunma, tuşlar, yükleme) cihazlara taşır. | `docker logs -f mercury-websocket` |
| **mercury-api** | REST API'yi (`/api/v1`), Swagger sayfalarını, MCP endpoint'ini ve **Logs** sayfasının verilerini sunar. Ayrıca grupları planlanan zamanda başlatır ve bitirir. | `docker logs -f mercury-api` |
| **mercury-api-groups-engine** | Veritabanındaki cihaz değişikliklerini izler. Grupların cihaz listelerini güncel tutar, açık sayfalara haber verir ve cihaz, kullanıcısının üyesi olmadığı bir gruba geçerse oturumu sonlandırır. | `docker logs -f mercury-api-groups-engine` |
| **mercury-provider** | Cihaz sağlayıcı. Android cihazlara ve Android TV'lere ADB ile (USB veya ağ üzerinden), LG TV ve Roku'lara ağ üzerinden bağlanır. Ekranı, dokunmayı, tuşları ve uygulama yüklemeyi yönetir. (portlar: 12010-12100, WebRTC için UDP 13000-13100) | `docker logs -f mercury-provider` |
| **mercury-ssl** | Tek seferlik çalışır. HTTPS sertifikası yoksa ya da Mercury'nin adresi değiştiyse self-signed sertifikayı üretir, sonra kapanır. | `~/.mercury-farm/mercury logs mercury-ssl` |

MongoDB'nin, `mercury-storage-temp`'in ve iki mesaj broker'ının portları yalnızca
Mac'te çalışan programlara açıktır (`127.0.0.1`), örneğin iOS provider'a.

### Hangi sorunda hangi loga bakılır

Loglara soldan sağa doğru bakın. Hangi logun *provider logu* olduğu cihaza
bağlıdır:

- Android cihazlar, LG TV ve Roku: `docker logs -f mercury-provider`
- iPhone, iPad ve Apple TV: Mac'teki
  `~/.mercury-farm-runtime/ios-provider.launchd.out.log` dosyası
- Samsung TV: `mercury samsung-tv` komutunun terminaldeki çıktısı

| Sorun | Bakılacak loglar |
|---|---|
| Ekran siyah ya da donuyor | Provider logu → `mercury-nginx` |
| Cihaz listede görünmüyor | Provider logu → `mercury-reaper` → `mercury-processor` |
| Giriş yapılamıyor | `mercury-auth` → `mercury-nginx` |
| Uygulama dosyası Mercury'ye yüklenemiyor | `mercury-storage-temp` → `mercury-storage-plugin-apk` (Android) |
| Ekran görüntüsü alınamıyor | Provider logu → `mercury-storage-temp` → `mercury-storage-plugin-image` |
| Sayfada **No connection to Mercury** (*Mercury ile bağlantı yok*) yazıyor ya da tarayıcı WebSocket hatası veriyor | `mercury-nginx` → `mercury-websocket` |
| Cihaz kendiliğinden **Disconnected** (*Bağlantı Kesildi*) durumuna düşüyor | `mercury-reaper` → provider logu |
| Arayüz açılmıyor | `mercury-app` → `mercury-nginx` |
| API hataları | `mercury-api` → `mercury-processor` |
| Grup ya da erişim sorunları | `mercury-api` → `mercury-api-groups-engine` |
| Veritabanı hataları | `mercury-mongo` → `mercury-migrate` |

### Faydalı komutlar

| Komut | Ne gösterir |
|---|---|
| `~/.mercury-farm/mercury status` | Çalışan container'lar ve durumları; duran bir container listede yer almaz |
| `~/.mercury-farm/mercury logs` | Bütün servislerin logları, canlı; **Ctrl+C** ile biter |
| `docker logs --tail 100 mercury-websocket` | Bir servisin son 100 satırı |
| `docker logs --since 5m mercury-provider` | Bir servisin son 5 dakikadaki logları |

`mercury logs` tek bir servisin adıyla da çalışır, örneğin
`~/.mercury-farm/mercury logs mercury-api`. Servis adları yukarıdaki container
adlarıyla aynıdır; yalnızca proxy'nin servis adı `nginx`'tir.

### Logs sayfası

Adminler kenar menüde **Logs**'u açar (`https://<MERCURY_DOMAIN>/log`). Sayfa,
processor, API ve WebSocket servislerinin, cihaz worker'larının ve Mercury'nin
cihaz eklentilerinin uyarılarını, hatalarını ve ölümcül hatalarını gösterir;
örneğin bağlantısı kesilen bir cihazı ya da hata veren bir worker'ı. Bilgi ve
debug kayıtları saklanmaz.

Bir worker'ın ölümcül hatayla kapanması, telefonun ya da bir uygulamanın çöktüğü
anlamına gelmez. Sayfa Logcat ya da iOS syslog akışı başlatmaz, Docker loglarını
içe aktarmaz ve işletim sisteminin çökme raporlarını toplamaz.

- **Last hour**, **Last 24 hours** ya da **Last 7 days** seçin. Yalnızca bir
  seviyenin, seri numarasının ya da kaynağın kayıtlarını görmek için ona, kaydın
  ayrıntıları için kaydın kendisine tıklayın.
- Filtre yazmak için **Search messages** (mesajın herhangi bir bölümü),
  **Device serial** ya da **Service tag** (değerin tamamı) alanını doldurup
  **Apply**'a tıklayın.
- Sayılar ve grafik yalnızca seçili seviyeyi ya da görünen sayfayı değil, tüm
  zaman aralığını seri numarası, kaynak ve arama filtreleriyle birlikte kapsar.
  Listede sayfa başına 100 kayıt vardır; **Download page** görünen sayfayı JSON
  olarak kaydeder. İlk sayfa beş saniyede bir yenilenir.
- **Clear all logs** yalnızca filtrelerin gösterdiklerini değil, saklanan tüm
  kayıtları siler.
- Her servis kayıtları beş saniyede bir yazar ve arada en çok 250 kayıt
  biriktirir. Uyarılar için sınır 150'dir; son 100 yer hatalara ve ölümcül
  hatalara ayrılır. Aşırı yükte bazı olaylar atlanabilir, henüz yazılmamış
  olaylar da süreç kapanınca kaybolabilir.
- MongoDB kayıtları yedi gün sonra siler. API, 150.000'i aşan eski kayıtları
  yaklaşık dakikada bir temizler. Kullanılan disk alanı mesajların boyutuna,
  indekslere ve veritabanının kendi ek yüküne bağlıdır.
- Şifre, token ya da başka bir gizli bilgi içeriyor gibi görünen satırlar
  `[redacted]` olarak saklanır. Yine de dışa aktardığınız dosyaları hassas veri
  sayın.

API, hesabı her istekte yeniden kontrol eder. Mock giriş e-postayı kanıt
istemeden kabul eder; ortak ağlarda başka bir
[giriş yöntemi](./authentication.md#türkçe) kullanın.
