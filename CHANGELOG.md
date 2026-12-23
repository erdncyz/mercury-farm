# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

## [0.27.0] — 2026-12-23

### Added / Eklendi

- Logs page: clicking an entry opens its details: the full message, time, device, process ID, the line of code that logged it and, when there is one, the error stack. One button copies them all. Entries stored before this version show only what was recorded then.
- Loglar sayfası: bir kayda tıklayınca detayı açılıyor: mesajın tamamı, zaman, cihaz, işlem numarası, kaydı yazan kod satırı ve varsa hatanın yığın izi (stack). Tek düğmeyle hepsi kopyalanabiliyor. Bu sürümden önceki kayıtlarda yalnızca o zaman saklanan bilgiler görünür.

### Fixed / Düzeltildi

- iOS: Page Up, Page Down, Home, End and F1–F12 on the computer's keyboard are sent to the device. Caps Lock, Num Lock, Insert and the menu key no longer fill the logs with "Unsupported iOS button", and that warning now names the key.
- iOS: bilgisayar klavyesindeki Page Up, Page Down, Home, End ve F1–F12 tuşları cihaza gönderiliyor. Caps Lock, Num Lock, Insert ve menü tuşu artık logları "Unsupported iOS button" uyarısıyla doldurmuyor; uyarı da artık tuşun adını yazıyor.

## [0.26.1] — 2026-12-23

### Changed / Değişti

- The whole device card opens the device, not only the strip at its bottom. The menu, serial number and note on the card keep their own clicks.
- Cihaz kartının yalnızca altındaki şerit değil, tamamı cihazı açıyor. Karttaki menü, seri numarası ve not kendi tıklamalarını koruyor.
- Device cards show their state in colour at a glance: the whole card is tinted and its strip filled, green when free, amber when someone else is using it, and blue with a thicker frame when it is yours.
- Cihaz kartlarının durumu renginden hemen anlaşılıyor: kartın tamamı renkleniyor ve şeridi doluyor; boşsa yeşil, başkası kullanıyorsa sarı, sizdeyse kalın çerçeveli mavi.
- In narrower windows, where the control panel sits below the screen, the device screen keeps a usable height.
- Kontrol panelinin ekranın altına geçtiği dar pencerelerde cihaz ekranı kullanılabilir bir yükseklikte kalıyor.

### Fixed / Düzeltildi

- Android: leaving a device and opening it again quickly no longer shows a frozen picture that still takes touches. The capture kept running for the next viewer replayed old frames that the browser discarded; a new viewer now starts a fresh one.
- Android: cihazdan çıkıp hemen yeniden girince artık dokunmaları alan ama donmuş bir görüntü gelmiyor. Sonraki izleyici için açık tutulan yayın, tarayıcının attığı eski kareleri yeniden gönderiyordu; yeni izleyici artık yayını baştan başlatıyor.
- Android: a picture that freezes after lost network packets recovers quickly. When the browser asks for a keyframe, the encoder restarts and sends one, instead of leaving the picture still for up to ten seconds or until something on the screen moves.
- Android: ağda paket kaybolduğunda donan görüntü hızla toparlanıyor. Tarayıcı anahtar kare istediğinde kodlayıcı yeniden başlayıp kareyi gönderiyor; önceden görüntü on saniyeye kadar ya da ekranda bir şey hareket edene kadar donuk kalıyordu.
- Android: the first opening over a slow adb connection is faster. The screen server is copied to the device once, ahead of the first viewer, instead of every time a capture starts.
- Android: yavaş adb bağlantısında ilk açılış hızlandı. Ekran sunucusu her yayın başlangıcında değil, ilk izleyiciden önce bir kez cihaza kopyalanıyor.
- Android: a log line with an unusually large process or thread number no longer crashes the device's worker.
- Android: olağandışı büyük süreç ya da iş parçacığı numarası içeren bir log satırı artık cihazın sürecini çökertmiyor.
- iOS 27+: touches work as soon as a device opens. The input helper needed about five seconds to start and dropped the first gestures; it is now started in advance and kept ready between sessions.
- iOS 27+: cihaz açılır açılmaz dokunmalar çalışıyor. Giriş yardımcısının başlaması yaklaşık beş saniye sürüyor ve ilk hareketler kayboluyordu; artık önceden başlatılıyor ve oturumlar arasında hazır tutuluyor.
- iOS 27+: Home and Open apps work right after an app turns the screen to landscape. The current orientation is read before each press, and Home is repeated if the app was still turning.
- iOS 27+: Home ve Open apps, bir uygulama ekranı yatay çevirdikten hemen sonra da çalışıyor. Her basıştan önce güncel yön okunuyor; uygulama o sırada hâlâ dönüyorsa Home yineleniyor.
- iOS below 27: iOS no longer kills WebDriverAgent after about a minute of watching a landscape screen. WebDriverAgent redrew every landscape frame on the device, at around 90% CPU; frames are now sent as captured and turned upright on the Mac, at around 8%.
- iOS 27 altı: yatay ekran izlenirken iOS artık WebDriverAgent'ı yaklaşık bir dakika sonra kapatmıyor. WebDriverAgent her yatay kareyi cihazda yeniden çiziyor ve CPU'nun yaklaşık %90'ını kullanıyordu; kareler artık çekildiği gibi gönderilip Mac'te düzeltiliyor, kullanım yaklaşık %8.
- iOS below 27: the session no longer times out while the device is being used. Touches did not count as activity.
- iOS 27 altı: cihaz kullanılırken oturum artık zaman aşımına uğramıyor. Dokunmalar etkinlik sayılmıyordu.
- iOS below 27: the screen returns after a single WebDriverAgent restart, in about three seconds. The screen capture was not told that WebDriverAgent was back and asked for a second restart.
- iOS 27 altı: ekran, WebDriverAgent bir kez yeniden başladıktan sonra yaklaşık üç saniyede geri geliyor. Ekran yakalama WebDriverAgent'ın döndüğünden haberdar olmuyor ve ikinci bir yeniden başlatma istiyordu.
- iOS below 27: a crash no longer starts two copies of WebDriverAgent, which took both down about five minutes later. Restarts requested at the same time now share one.
- iOS 27 altı: çökmeden sonra artık WebDriverAgent'ın iki kopyası başlamıyor; bu durum yaklaşık beş dakika sonra ikisini de kapatıyordu. Aynı anda gelen yeniden başlatma istekleri artık tek bir başlatmayı paylaşıyor.
- iOS: a device no longer looks free while nobody can open it. After a provider restart, a delayed "ready" message erased the owner of a user who had already reconnected; it now waits until that user leaves.
- iOS: cihaz artık kimse açamadığı hâlde boş görünmüyor. Provider yeniden başladıktan sonra geciken "hazır" mesajı, çoktan yeniden bağlanmış kullanıcının sahipliğini siliyordu; mesaj artık o kullanıcı çıkana kadar bekliyor.

## [0.26.0] — 2026-12-22

### Changed / Değişti

- Mercury runs on Node.js 26 LTS (26.15.1) everywhere: the Docker image, CI and the Mac host. The installer and `mercury update` install that Node.js in `~/.mercury-farm/node`, checksum-verified, and the iOS provider and Appium run on it instead of Homebrew's, so `brew upgrade` no longer changes the Node they run on. Homebrew's `node` is no longer a prerequisite, and `mercury status` shows the Node.js in use.
- Mercury her yerde Node.js 26 LTS (26.15.1) ile çalışıyor: Docker imajı, CI ve Mac sunucusu. Kurulum ve `mercury update` bu Node.js'i checksum'ını doğrulayarak `~/.mercury-farm/node` altına kuruyor; iOS provider ve Appium Homebrew'unki yerine bununla çalışıyor, böylece `brew upgrade` çalıştıkları Node'u artık değiştirmiyor. Homebrew'un `node` paketi artık ön koşul değil; `mercury status` kullanılan Node.js'i gösteriyor.

## [0.25.0] — 2026-12-22

### Added / Eklendi

- Device cards and the login page draw each device like the real thing: a home screen in its platform's style (wallpaper, status bar, apps and dock) with the Apple or Android logo in the middle. The iPhone Duo has its own unfolded shape. The drawings are inline, so nothing extra is downloaded.
- Cihaz kartları ve giriş sayfası her cihazı gerçeğine benzer çiziyor: platformunun tarzında bir ana ekran (duvar kağıdı, durum çubuğu, uygulamalar ve dock) ve ortasında Apple ya da Android logosu. iPhone Duo'nun kendi açık hâli var. Çizimler sayfanın içinde; fazladan bir şey indirilmiyor.
- The Fold section shows the iPhone Duo from the side, with its hinge turning to the pose you pick, and sits on the Dashboard tab instead of Advanced.
- Katlama bölümü iPhone Duo'yu yandan gösteriyor, menteşesi seçilen poza dönüyor; bölüm Advanced yerine Dashboard sekmesinde.
- `mercury status` says whether the simulator helper (idb_companion) is installed, incomplete or missing.
- `mercury status`, simülatör yardımcısının (idb_companion) kurulu, eksik ya da hiç olmadığını gösteriyor.

### Fixed / Düzeltildi

- iOS simulators, the iPhone Duo too, no longer open to a blank screen on a host that never built Meta idb. Deploy (install, update and `mercury ios-auto`) builds idb_companion with its SimulatorFrameworkBridge when `IOS_ALLOW_SIMULATORS=1`, installing XcodeGen and protobuf with Homebrew if needed. A missing companion is logged once with the command that installs it, instead of "spawn idb_companion ENOENT" every second.
- iOS simülatörleri (iPhone Duo dahil), Meta idb'nin hiç derlenmediği bir sunucuda artık boş ekranla açılmıyor. Deploy (kurulum, güncelleme ve `mercury ios-auto`), `IOS_ALLOW_SIMULATORS=1` olduğunda idb_companion'u SimulatorFrameworkBridge ile birlikte derliyor; gerekirse XcodeGen ve protobuf'u Homebrew ile kuruyor. Eksik companion, her saniye "spawn idb_companion ENOENT" yazmak yerine kurulum komutuyla birlikte bir kez loglanıyor.
- The iPhone Duo's Closed, Partially open and Fully open buttons work. They failed with "Could not change the pose" because idb's simulator bridge was not installed and the request gave up after 5 seconds; the bridge is installed now, the pose waits up to 30 seconds and falls back to AXe.
- iPhone Duo'nun Closed, Partially open ve Fully open düğmeleri çalışıyor. idb'nin simülatör köprüsü kurulu olmadığı ve istek 5 saniyede vazgeçtiği için "Could not change the pose" hatası veriyorlardı; köprü artık kuruluyor, poz 30 saniyeye kadar bekliyor ve olmazsa AXe'ye düşüyor.
- Touches work on a device page opened before the device reported its screen size. They were dropped without a word until a reload; the page now asks for the size again and recovers by itself.
- Cihaz ekran boyutunu bildirmeden önce açılan cihaz sayfasında dokunmalar çalışıyor. Sayfa yenilenene kadar sessizce atılıyorlardı; sayfa artık boyutu yeniden istiyor ve kendiliğinden toparlanıyor.

### Changed / Değişti

- appium-ios-remotexpc, which carries the iOS 27+ screen stream, is updated to 6.2.12.
- iOS 27+ ekran akışını taşıyan appium-ios-remotexpc 6.2.12'ye güncellendi.

## [0.24.1] — 2026-12-21

### Changed / Değişti

- The device wall on the login page is centred and drifts down endlessly and smoothly. It holds 120 fps and stops when the system asks for reduced motion.
- Giriş sayfasındaki cihaz duvarı ortalandı ve sonsuz, akıcı şekilde aşağı kayıyor. 120 fps'de çalışıyor ve sistem hareketin azaltılmasını istediğinde duruyor.

### Fixed / Düzeltildi

- A live screen that stops updating recovers by itself. If no H.264 frame is drawn for 3 seconds, the decoder restarts. A screen that has just opened shows CONNECTING until its first frame, instead of flashing LIVE → CONNECTING → LIVE.
- Güncellenmeyi bırakan canlı ekran kendini toparlıyor: 3 saniye boyunca H.264 karesi çizilmezse çözücü yeniden başlıyor. Yeni açılan ekran, LIVE → CONNECTING → LIVE diye yanıp sönmek yerine ilk karesi gelene kadar CONNECTING gösteriyor.
- WDA no longer gets killed after about a minute of watching an iPad or a large iPhone (iOS 17–26). The "WDA process exited (xcodebuild 65)" errors were iOS killing WDA for CPU use: below 100% scale it decoded, redrew and re-encoded every frame on the device. Real devices now stream at full scale, which passes the device's JPEG straight through; the Mac already scales frames for H.264.
- iPad ve büyük iPhone'lar (iOS 17–26) izlenirken WDA artık yaklaşık bir dakika sonra kapanmıyor. "WDA process exited (xcodebuild 65)" hataları, iOS'un WDA'yı CPU kullanımı yüzünden kapatmasıydı: ölçek %100'ün altındayken her kare cihazda açılıp yeniden çiziliyor ve yeniden kodlanıyordu. Gerçek cihazlar artık tam ölçekte yayın yapıyor; cihazın JPEG'i olduğu gibi geçiyor ve kareleri H.264 için Mac küçültüyor.
- Home leaves the app switcher, App Library and Today View on iPhones and iPads running iOS 17 to 26. WDA's Home only brought SpringBoard to the front, and those screens are already SpringBoard, so the button did nothing there. These devices now get a hardware Home press, with WDA as the fallback.
- iOS 17–26 çalışan iPhone ve iPad'lerde Home artık uygulama değiştiriciden, App Library'den ve Bugün ekranından çıkıyor. WDA'nın Home'u yalnızca SpringBoard'u öne getiriyordu; bu ekranlar zaten SpringBoard olduğu için düğme orada hiçbir şey yapmıyordu. Bu cihazlara artık donanımsal Home basışı gönderiliyor, olmazsa WDA'ya düşülüyor.
- Home and Open apps work on an iPhone or iPad held in landscape (iOS 27+). The Home swipe started on the panel's portrait bottom edge, which is a side of the screen in landscape, so apps took it as an in-app swipe. Rotated devices now get a hardware Home press (twice for the app switcher).
- Yatay tutulan iPhone ve iPad'lerde (iOS 27+) Home ve Open apps çalışıyor. Home kaydırması panelin dikey konumdaki alt kenarından başlıyordu; bu kenar yatayda ekranın yanına denk geldiği için uygulamalar bunu uygulama içi kaydırma olarak algılıyordu. Döndürülmüş cihazlara artık donanımsal Home basışı gönderiliyor (uygulama değiştirici için iki kez).
- Paste on Android works again. After the clipboard was set, sending Ctrl+V read a key code that does not exist and failed every time with "Paste failed". The Logs page now also shows why a paste or copy failed and which model has no device data.
- Android'de yapıştırma yeniden çalışıyor. Pano doldurulduktan sonra Ctrl+V gönderilirken var olmayan bir tuş kodu okunuyordu ve her seferinde "Paste failed" hatası veriyordu. Loglar sayfası artık yapıştırma/kopyalamanın neden başarısız olduğunu ve verisi bulunmayan cihaz modelini de gösteriyor.
- Expected events no longer show up as errors in the logs: the first misses while a device's agent socket opens, a registration that times out once while the services start and is retried, and a single WDA MJPEG reconnect after a provider restart. An iPhone or iPad below iOS 27 no longer logs a warning when it first opens with WDA MJPEG, which is its normal screen source. A leftover `DB_URL_DEBUG` line no longer prints on every start.
- Beklenen durumlar artık loglarda hata olarak görünmüyor: cihaz ajanının soketi açılırken ilk denemelerin başarısız olması, servisler başlarken bir kez zaman aşımına uğrayıp tekrar denenen kayıt ve provider yeniden başladıktan sonra tek bir WDA MJPEG yeniden bağlantısı. iOS 27 altındaki iPhone/iPad'ler ilk açılışta, normal ekran kaynakları olan WDA MJPEG'e geçtikleri için artık uyarı yazmıyor. Her açılışta yazılan artık `DB_URL_DEBUG` satırı kaldırıldı.
- `mercury` commands and `install.sh` find Homebrew's `node`/`npm` and Docker Desktop's `docker` when run over a plain `ssh host 'command'`, which does not read the shell profile. Before, `mercury update` stopped with "Missing required commands: docker node npm" and `mercury ios-tunnel install` with "Node.js is required".
- `mercury` komutları ve `install.sh`, kabuk profilini okumayan düz bir `ssh host 'komut'` ile çalıştırıldığında da Homebrew'un `node`/`npm` ve Docker Desktop'ın `docker` komutlarını buluyor. Önceden `mercury update` "Missing required commands: docker node npm", `mercury ios-tunnel install` ise "Node.js is required" hatasıyla duruyordu.
- `scripts/check-appium-setup.sh` checks the Appium that Mercury manages under `~/.mercury-farm/appium` and its drivers, instead of failing with "appium is missing. Install: npm install -g appium" on a working host.
- `scripts/check-appium-setup.sh`, çalışan bir sunucuda "appium is missing. Install: npm install -g appium" diye hata vermek yerine Mercury'nin `~/.mercury-farm/appium` altında yönettiği Appium'u ve sürücülerini kontrol ediyor.

## [0.24.0] — 2026-12-21

### Added / Eklendi

- iOS 27 does not show system alerts (permission prompts, Apple Account sign-in requests) in the live screen, and they block every touch until answered. The Alerts key on an iPhone reads the open alert through WebDriverAgent and shows its buttons over the screen; pressing Home with no new frame checks for one automatically.
- iOS 27 sistem uyarılarını (izin soruları, Apple Hesabı giriş talepleri) canlı ekranda göstermiyor ve bu uyarılar yanıtlanana kadar tüm dokunuşları engelliyor. iPhone'daki Uyarılar tuşu açık uyarıyı WebDriverAgent ile okuyup düğmeleriyle ekranın üstünde gösteriyor; Home'a basıldıktan sonra yeni kare gelmezse otomatik kontrol ediliyor.
- While Appium Inspector drives a device, its screen is covered with "Appium Inspector is in control" and a Stop Inspector button. Before, the screen looked frozen because Mercury refuses manual input during that time.
- Appium Inspector cihazı kullanırken ekran "Cihaz şu an Appium Inspector'da" uyarısı ve Inspector'ı durdur düğmesiyle kapanıyor. Önceden Mercury bu sırada elle girişi reddettiği için ekran donmuş gibi görünüyordu.
- The device list, device settings and login page draw four built-in shapes (Android phone, iPhone, iPad, Android tablet) instead of loading device photos.
- Cihaz listesi, cihaz ayarları ve giriş sayfası cihaz fotoğrafları yüklemek yerine dört yerleşik şekil (Android telefon, iPhone, iPad, Android tablet) çiziyor.
- Each control session logs how many touch events arrived and how many H.264 frames were sent, dropped or held, so a screen that "does not move" can be traced to input or video.
- Her kontrol oturumu kaç dokunuşun geldiğini ve kaç H.264 karesinin gönderildiğini, düşürüldüğünü veya bekletildiğini logluyor; "hareket etmeyen" bir ekranın girişten mi görüntüden mi kaynaklandığı anlaşılabiliyor.

### Changed / Değişti

- "In use" shows the name of the person holding the device in its own colour, and only that person sees Open; admins no longer try to join someone else's session.
- "Kullanımda" cihazı tutan kişinin adını kendi renginde gösteriyor ve yalnızca o kişi Aç'ı görüyor; adminler artık başkasının oturumuna katılmaya çalışmıyor.
- WebDriverAgent 17.6.0 (with Mercury's screen-points patch), UiAutomator2 driver 10.8.8, `appium-ios-remotexpc` 6.2.10 and MCP SDK 1.32.3.
- WebDriverAgent 17.6.0 (Mercury ekran noktası yamasıyla), UiAutomator2 sürücüsü 10.8.8, `appium-ios-remotexpc` 6.2.10 ve MCP SDK 1.32.3.
- Built UI assets are cached for a year (their names change with each build), device and locale files for a day, and HTML is never cached.
- Derlenmiş arayüz dosyaları bir yıl (her derlemede adları değişiyor), cihaz ve dil dosyaları bir gün önbelleğe alınıyor; HTML hiç önbelleğe alınmıyor.

### Fixed / Düzeltildi

- iPhones no longer show the Android boot screen for a moment while the device record loads.
- iPhone'lar cihaz bilgisi yüklenirken artık bir an Android açılış ekranı göstermiyor.
- Pasting on Android devices that refuse clipboard writes (Samsung on Android 17) types the text instead. Typed text is quoted for the device shell, so quotes and `$(...)` arrive literally.
- Panoya yazmayı reddeden Android cihazlarda (Android 17'deki Samsung) yapıştırma metni yazarak gönderiyor. Yazılan metin cihaz kabuğu için tırnaklanıyor; tırnaklar ve `$(...)` olduğu gibi ulaşıyor.
- Stopping WebDriverAgent no longer makes Xcode collect test diagnostics (`devicectl diagnose`), which took long and failed.
- WebDriverAgent'ı durdurmak artık Xcode'un uzun süren ve başarısız olan test tanılaması (`devicectl diagnose`) toplamasına yol açmıyor.

## [0.23.0] — 2026-12-20

### Added / Eklendi

- A new web interface, built from the Mercury pen.dev design: devices, device control (also landscape, iPhone Duo and simulator layouts), builds, usage, logs, groups, settings, Appium and MCP pages.
- pen.dev tasarımından yapılan yeni web arayüzü: cihazlar, cihaz kontrolü (yatay, iPhone Duo ve simülatör görünümleri dahil), build'ler, kullanım, loglar, gruplar, ayarlar, Appium ve MCP sayfaları.
- While a device screen opens, iPhones show an Apple start-up screen and Android devices their own loading screen.
- Cihaz ekranı açılırken iPhone'larda Apple tarzı, Android cihazlarda kendine özgü bir yükleme ekranı görünüyor.
- Settings → Keys shows when each access token was created and last used.
- Ayarlar → Anahtarlar her erişim anahtarının ne zaman oluşturulduğunu ve en son ne zaman kullanıldığını gösteriyor.
- Scenarios reported to a build can name the device that ran them (`serial`, in the REST API and the MCP `report_scenarios` tool); the build page shows the device next to each scenario.
- Build'e bildirilen senaryolar onları koşan cihazı belirtebiliyor (REST API'de ve MCP `report_scenarios` aracında `serial`); build sayfası cihazı her senaryonun yanında gösteriyor.
- The Logs page has a volume chart over the chosen time range, with errors marked.
- Loglar sayfasında seçilen zaman aralığı için, hataları işaretleyen bir hacim grafiği var.

### Fixed / Düzeltildi

- iPhone volume, lock and unlock buttons reach the device again: Mercury keeps one hardware-button session per control session instead of one per press, which the device dropped. Unlock now wakes the screen.
- iPhone ses, kilit ve kilit açma tuşları yeniden cihaza ulaşıyor: Mercury her basışta yeni bir donanım tuşu oturumu açmak yerine kontrol boyunca tek oturum tutuyor; cihaz yeni oturumlardaki basışları düşürüyordu. Kilit açma artık ekranı da uyandırıyor.
- iPhone device logs stream with `idevicesyslog`; the log stream stops when you leave the device. Starting the Android log no longer stops the websocket service.
- iPhone cihaz logları `idevicesyslog` ile akıyor ve cihazdan çıkınca log akışı duruyor. Android logunu başlatmak artık websocket servisini durdurmuyor.
- The device screen stays in place while the log panel streams, and zooming back in after Fit restores its full size.
- Log paneli akarken cihaz ekranı yerinde kalıyor; Fit ile küçültüp tekrar büyütünce tam boyutuna dönüyor.
- The file browser opens folders on simulators and Android devices; physical iPhones no longer show a Files tab they cannot use.
- Dosya gezgini simülatörlerde ve Android cihazlarda klasörleri açıyor; fiziksel iPhone'lar artık kullanamadıkları Dosyalar sekmesini göstermiyor.
- Reinstalling with `install.sh` on a Mac that already runs the iOS provider refreshes the provider too, so it no longer keeps running the previous release.
- iOS provider'ı zaten çalışan bir Mac'te `install.sh` ile yeniden kurulum provider'ı da yeniliyor; artık önceki sürümle çalışmaya devam etmiyor.

### Documentation / Dokümantasyon

- README and guides name the `sudo` prompt of `mercury ios-auto`, reloading tabs after an update, and what to do when a company VPN blocks the Mac's own address.
- README ve rehberler `mercury ios-auto`'nun `sudo` sorusunu, güncellemeden sonra sekmeleri yenilemeyi ve şirket VPN'i Mac'in kendi adresini engellediğinde yapılacakları anlatıyor.

## [0.22.0] — 2026-12-20

### Added / Eklendi

- `mercury auth` shows or changes how users sign in. `mercury auth ldap` asks for the company directory details (the service account password is asked hidden), saves them in `config/variables.env` and restarts the sign-in and web services; `mercury auth mock` goes back to signing in with any name and email. Settings survive `mercury update`. Before, LDAP needed hand edits to `docker-compose-macos.yaml` that an update replaced.
- `mercury auth` kullanıcıların nasıl giriş yaptığını gösteriyor veya değiştiriyor. `mercury auth ldap` şirket dizini bilgilerini soruyor (servis hesabı şifresi gizli soruluyor), bunları `config/variables.env` içine kaydediyor ve giriş ile web servislerini yeniden başlatıyor; `mercury auth mock` herhangi bir ad ve e-postayla girişe geri dönüyor. Ayarlar `mercury update` sonrasında korunuyor. Önceden LDAP, güncellemenin üzerine yazdığı `docker-compose-macos.yaml` dosyasında elle değişiklik gerektiriyordu.
- LDAP over `ldaps://` works with a company certificate authority: `mercury auth ldap --ca-file FILE`.
- `ldaps://` üzerinden LDAP, şirketin kendi sertifika otoritesiyle çalışıyor: `mercury auth ldap --ca-file DOSYA`.
- LDAP admins: `--admin-user` names users or emails that become admins when they sign in, and members of the `--admin-group` directory group become admins even if they signed in before joining it. Admins given in Mercury keep the role. Before, nobody could become an admin after switching to LDAP unless the group mapping matched at their first sign-in.
- LDAP adminleri: `--admin-user` giriş yaptığında admin olacak kullanıcı adlarını veya e-postaları belirliyor; `--admin-group` dizin grubunun üyeleri, gruba katılmadan önce giriş yapmış olsalar bile admin oluyor. Mercury'de verilen admin yetkisi korunuyor. Önceden LDAP'a geçildikten sonra, grup eşlemesi ilk girişte tutmadıysa kimse admin olamıyordu.

### Fixed / Düzeltildi

- The LDAP sign-in service no longer stops when the directory cannot be reached or its certificate is not trusted; the sign-in fails and the reason is logged.
- LDAP giriş servisi, dizine ulaşılamadığında veya sertifikasına güvenilmediğinde artık durmuyor; giriş başarısız oluyor ve nedeni loglanıyor.

### Documentation / Dokümantasyon

- New [Sign-in methods](docs/authentication.md) guide in English and Turkish: mock or LDAP sign-in, the details to ask your directory administrator, who becomes an admin and common LDAP errors.
- İngilizce ve Türkçe yeni [Giriş yöntemleri](docs/authentication.md#türkçe) rehberi: mock veya LDAP girişi, dizin yöneticisinden istenecek bilgiler, kimin admin olduğu ve sık görülen LDAP hataları.

## [0.21.0] — 2026-12-20

### Added / Eklendi

- Android tests through Mercury's Appium need no manual setup. `mercury update` and `mercury appium` install Java 17 (Eclipse Temurin) and the Android SDK build-tools into `~/.mercury-farm/android` without `sudo`, verified against the published checksums; an existing Android Studio SDK or Java 17+ is used instead. The SDK reuses the Mac's own `adb`, so the devices Mercury serves stay connected.
- Mercury'nin Appium'u üzerinden Android testleri elle kurulum gerektirmiyor. `mercury update` ve `mercury appium`, Java 17'yi (Eclipse Temurin) ve Android SDK build-tools'u yayınlanan checksum'larla doğrulayarak `sudo` olmadan `~/.mercury-farm/android` altına kuruyor; varsa Android Studio SDK'sı veya Java 17+ kullanılıyor. SDK, Mac'in kendi `adb`'sini kullanıyor; Mercury'nin sunduğu cihazlar bağlı kalıyor.
- Mercury trusts the ADB key of its own Mac while a device is reserved (`MERCURY_TRUSTED_ADB_KEYS`, written by `mercury up`). Users no longer add the Mercury Mac's `adbkey.pub` to their account; before, Android Appium sessions failed with *The device rejected the ADB key of the Appium host* or *device offline*.
- Mercury, cihaz ayrıldığı sürece kendi Mac'inin ADB anahtarına güveniyor (`MERCURY_TRUSTED_ADB_KEYS`, `mercury up` yazar). Kullanıcılar artık Mercury Mac'inin `adbkey.pub` dosyasını hesaplarına eklemiyor; önceden Android Appium oturumları *The device rejected the ADB key of the Appium host* veya *device offline* hatası veriyordu.
- `mercury status` shows whether Android tests through Appium are ready and whether the Mercury Mac's ADB key is trusted.
- `mercury status` Appium ile Android testlerinin hazır olup olmadığını ve Mercury Mac'inin ADB anahtarına güvenilip güvenilmediğini gösteriyor.
- `mercury cert` shows how to make browsers trust Mercury's certificate, with ready-to-paste commands for macOS and Windows and the certificate's fingerprint. Each Mercury serves its certificate at `http://<MERCURY_DOMAIN>/mercury.crt`, so trusting it once per computer removes the browser warning.
- `mercury cert`, tarayıcıların Mercury sertifikasına nasıl güveneceğini macOS ve Windows için kopyalanmaya hazır komutlar ve sertifikanın parmak iziyle gösteriyor. Her Mercury sertifikasını `http://<MERCURY_DOMAIN>/mercury.crt` adresinde sunuyor; her bilgisayarda bir kez güvenilir olarak eklemek tarayıcı uyarısını kaldırıyor.

### Fixed / Düzeltildi

- Wi-Fi, ringer, Bluetooth, account and SD card actions on Android devices answer again instead of failing with `….timeout is not a function`.
- Android cihazlarda Wi-Fi, zil, Bluetooth, hesap ve SD kart işlemleri `….timeout is not a function` hatasıyla düşmek yerine yeniden yanıt veriyor.
- Installing an Android app with launch starts the activity the app declares for the launcher. Before, Mercury always started `.MainActivity` and reported the installation as failed for apps with another launcher activity; a launch failure no longer fails an installed app.
- Android uygulaması başlatarak kurulduğunda, uygulamanın launcher için tanımladığı activity başlatılıyor. Önceden Mercury her zaman `.MainActivity`'yi başlatıyor ve başka launcher activity'si olan uygulamalarda kurulumu başarısız gösteriyordu; başlatma hatası artık kurulmuş uygulamayı başarısız göstermiyor.
- Android device names no longer end with a newline (for example `Galaxy S25+\n`) in the device list, usage sessions and builds; stored names are trimmed on startup.
- Android cihaz adları cihaz listesinde, kullanım oturumlarında ve build'lerde artık satır sonuyla bitmiyor (örneğin `Galaxy S25+\n`); kayıtlı adlar açılışta düzeltiliyor.
- When an Android Appium session fails to start, Mercury's Appium plugin disconnects the device endpoint. Before, the Mac's `adb` kept an offline endpoint that broke the next reservation of that device.
- Android Appium oturumu başlayamadığında Mercury'nin Appium eklentisi cihaz adresinin bağlantısını kesiyor. Önceden Mac'in `adb`'si çevrim dışı bir adres tutuyor ve cihazın bir sonraki ayrılmasını bozuyordu.
- Releasing an Android device no longer changes anything on it. The cleanup left from the upstream project cleared browser data, turned the brightness to 0, muted the device and uninstalled Samsung's clipboard services, which broke the clipboard history and the keyboard's paste panel on Samsung devices. Mercury now only presses Home and unlocks rotation.
- Android cihaz bırakılırken artık cihazda hiçbir şey değiştirilmiyor. Upstream projeden kalan temizlik tarayıcı verilerini siliyor, parlaklığı 0'a çekiyor, sesi kapatıyor ve Samsung'un pano servislerini kaldırıyordu; bu da Samsung cihazlarda pano geçmişini ve klavyenin yapıştırma panelini bozuyordu. Mercury artık yalnızca Ana ekran tuşuna basıyor ve döndürme kilidini açıyor.

- The **Use** button on the device list is a plain link that screen readers announce as "Use" with the device serial; it was a button inside a link announced as "available". Stopping a device asks "Stop using this device?" instead of warning that it will be cleaned, and the deep link field suggests `https://example.com` instead of `https://vk.com`.
- Cihaz listesindeki **Use** düğmesi artık ekran okuyucuların cihaz seri numarasıyla "Use" diye okuduğu düz bir bağlantı; önceden bağlantı içinde "available" diye okunan bir düğmeydi. Cihazı bırakırken artık "cihaz temizlenecek" uyarısı yerine "Bu cihazı bırakmak istiyor musunuz?" soruluyor; deep link alanı `https://vk.com` yerine `https://example.com` öneriyor.
- Admin logs are quieter: iPhones and iPads below iOS 27 log their normal switch to WebDriverAgent screen capture as information instead of a warning, and the internal "Legacy constructor lookup" notice is a debug message.
- Admin logları daha sade: iOS 27 altı iPhone ve iPad'lerin olağan WebDriverAgent ekran yakalamaya geçişi artık uyarı değil bilgi olarak kaydediliyor; dahili "Legacy constructor lookup" notu debug mesajı oldu.

### Documentation / Dokümantasyon

- The README is a short hub with demo GIFs for iOS, Android and Appium Inspector, and links to step-by-step guides in English and Turkish: installation, update, iOS devices (iOS 27+ and older), Android devices, Appium, automation, troubleshooting, hardware and screen streaming. Outdated design notes and the local Appium install guide were removed.
- README; iOS, Android ve Appium Inspector demo GIF'leri ve İngilizce/Türkçe adım adım rehberlere bağlantılar içeren kısa bir giriş sayfası oldu: kurulum, güncelleme, iOS cihazlar (iOS 27+ ve eski), Android cihazlar, Appium, otomasyon, sorun giderme, donanım ve görüntü akışı. Eskimiş tasarım notları ve yerel Appium kurulum rehberi kaldırıldı.
- The README now walks through installation in five steps, including the prerequisites, what `<MERCURY_DOMAIN>` is and how to pass the browser's certificate warning, how to use and release a device, the expected screen speed per iOS version, what to do when a device does not appear, and a security note. The iOS guides now give the measured frame rates: up to 60 fps on iOS 27+ and about 15–20 fps below iOS 27.
- README artık kurulumu beş adımda anlatıyor: gereksinimler, `<MERCURY_DOMAIN>`'in ne olduğu ve tarayıcının sertifika uyarısının nasıl geçileceği, cihazın nasıl kullanılıp bırakılacağı, iOS sürümüne göre beklenen ekran hızı, cihaz görünmediğinde yapılacaklar ve bir güvenlik notu. iOS rehberleri ölçülen kare hızlarını veriyor: iOS 27+ için 60 fps'e kadar, iOS 27 altı için yaklaşık 15–20 fps.

## [0.20.3] — 2026-12-19

### Fixed / Düzeltildi

- An Android device no longer drops with *Device was disconnected* when an ADB client with an unaccepted key connects to its remote endpoint, for example the Mercury Mac's own `adb` reconnecting to an endpoint from an earlier Appium session. Mercury now closes only that connection; before, the rejection ended the whole device worker.
- Kabul edilmemiş anahtarla bir ADB istemcisi cihazın uzak adresine bağlandığında (örneğin Mercury Mac'inin kendi `adb`'si önceki bir Appium oturumunun adresine yeniden bağlandığında) Android cihaz artık *Device was disconnected* hatasıyla düşmüyor. Mercury yalnızca o bağlantıyı kapatıyor; önceden ret tüm cihaz worker'ını sonlandırıyordu.
- Android tests through Mercury's Appium (`http://<MERCURY_DOMAIN>/appium`) start again. The Appium plugin waits for the ADB key handshake instead of failing on its first `unauthorized` state, and disconnects the device endpoint when the session ends.
- Mercury'nin Appium'u (`http://<MERCURY_DOMAIN>/appium`) üzerinden Android testleri yeniden başlıyor. Appium eklentisi ilk `unauthorized` durumunda hata vermek yerine ADB anahtar el sıkışmasını bekliyor ve oturum bitince cihaz adresinin bağlantısını kesiyor.
- `mercury update` and `mercury appium` install the Appium plugin of the new release. npm kept the old copy because the plugin's version did not change.
- `mercury update` ve `mercury appium` yeni sürümün Appium eklentisini kuruyor. Eklentinin sürümü değişmediği için npm eski kopyayı tutuyordu.

## [0.20.2] — 2026-12-19

### Fixed / Düzeltildi

- Appium tests run from other machines no longer fail with `CERTIFICATE_VERIFY_FAILED` / `self signed certificate`. The README and `mercury status` now give the Appium server as `http://<MERCURY_DOMAIN>/appium` (port 80, SSL off) instead of `https://`, explain that port 4723 is only open on the Mercury Mac, and list both errors under troubleshooting.
- Başka makinelerden çalışan Appium testleri artık `CERTIFICATE_VERIFY_FAILED` / `self signed certificate` hatası almıyor. README ve `mercury status` Appium sunucusunu `https://` yerine `http://<MERCURY_DOMAIN>/appium` (port 80, SSL kapalı) olarak veriyor, 4723 portunun yalnızca Mercury Mac'inde açık olduğunu açıklıyor ve iki hatayı sorun giderme bölümünde listeliyor.

## [0.20.1] — 2026-12-18

### Added / Eklendi

- `mercury wda-signing` lists the Apple teams of the Mac's signing certificates, and `mercury wda-signing TEAM_ID [BUNDLE_ID]` saves the team that signs WebDriverAgent. The setting survives updates, so nobody has to set the team in Xcode again.
- `mercury wda-signing` Mac'teki imza sertifikalarının Apple ekiplerini listeler; `mercury wda-signing TEAM_ID [BUNDLE_ID]` WebDriverAgent'ı imzalayacak ekibi kaydeder. Ayar güncellemelerde korunur; ekibi Xcode'da yeniden ayarlamak gerekmez.
- `mercury ios-auto` and `mercury update` now finish the iOS setup in one step: they also build the iOS 27+ touch input helper when it is missing, install or update the managed Appium server, and warn when no signing team is saved. `mercury status` shows the signing team, the input helper and Appium.
- `mercury ios-auto` ve `mercury update` artık iOS kurulumunu tek adımda tamamlıyor: eksikse iOS 27+ dokunma yardımcısını derliyor, yönetilen Appium sunucusunu kuruyor veya güncelliyor ve imzalama ekibi kayıtlı değilse uyarıyor. `mercury status` imzalama ekibini, dokunma yardımcısını ve Appium'u gösteriyor.
- The README walks through installation and updates step by step, explains how to use Appium through Mercury (`http://<MERCURY_DOMAIN>/appium`, Inspector at `/inspector`) and lists fixes for common iOS and Appium errors.
- README kurulumu ve güncellemeyi adım adım anlatıyor, Mercury üzerinden Appium kullanımını (`http://<MERCURY_DOMAIN>/appium`, Inspector `/inspector`) açıklıyor ve sık görülen iOS ve Appium hatalarının çözümlerini listeliyor.

### Fixed / Düzeltildi

- Physical iPhones and iPads below iOS 27 show their screen and take input again. Since 0.20 they were listed but showed "Unable to start the device screen stream", because the native screen stream needs iOS 27. They use WDA for manual control as in 0.19; iOS 27+ devices and simulators keep the native path.
- iOS 27 altındaki fiziksel iPhone ve iPad'ler yeniden ekran gösteriyor ve dokunmayı alıyor. 0.20'den beri listede görünüyor ama "Unable to start the device screen stream" hatası veriyorlardı, çünkü yerel ekran akışı iOS 27 gerektiriyor. Bu cihazlar manuel kontrolde 0.19'daki gibi WDA kullanıyor; iOS 27+ cihazlar ve simülatörler yerel yolda kalıyor.
- The iOS provider finds devices again after macOS restarts usbmuxd. Before, every iPhone disappeared from the list until the provider was restarted.
- iOS provider, macOS usbmuxd'yi yeniden başlattıktan sonra cihazları yeniden buluyor. Önceden provider yeniden başlatılana kadar tüm iPhone'lar listeden kayboluyordu.
- **Appium Inspector** works again after `mercury update`. The update could stop the managed Appium server and fail to start it again, and later updates then skipped it, so Inspector never opened a session.
- **Appium Inspector** `mercury update` sonrasında yeniden çalışıyor. Güncelleme yönetilen Appium sunucusunu durdurup yeniden başlatamayabiliyordu, sonraki güncellemeler de onu atlıyordu; bu yüzden Inspector oturum açamıyordu.

## [0.20.0] — 2026-12-18

### Added / Eklendi

- An **Appium Inspector** tab next to Info opens Appium Inspector in a new browser tab with the session already running, on iOS and Android. Users tap and swipe through the device and copy locators without installing Appium. Stop ends the Appium session and, on iOS, WDA.
- Info'nun yanındaki **Appium Inspector** sekmesi iOS ve Android'de Appium Inspector'ı oturum açılmış olarak yeni bir tarayıcı sekmesinde açar. Kullanıcı Appium kurmadan cihazda dokunup kaydırabilir ve locator kopyalayabilir. Durdurmak Appium oturumunu ve iOS'ta WDA'yı kapatır.
- `mercury appium` installs a managed Appium 4.1 server with the XCUITest and UiAutomator2 drivers and the Inspector plugin, served through Mercury at `/appium` and `/inspector`.
- `mercury appium`, XCUITest ve UiAutomator2 sürücüleri ile Inspector eklentisini içeren yönetilen bir Appium 4.1 sunucusu kurar; sunucu Mercury üzerinden `/appium` ve `/inspector` adreslerinden erişilir.
- Manual iOS control no longer needs WDA. Simulators use Meta idb; physical iOS 27+ devices use native RemoteXPC video and Fast Input. `scripts/install-ios-native.sh` builds the helpers.
- Manuel iOS kontrolü artık WDA gerektirmez. Simülatörler Meta idb, fiziksel iOS 27+ cihazlar yerel RemoteXPC görüntüsü ve Fast Input kullanır. Yardımcı araçları `scripts/install-ios-native.sh` derler.

### Changed / Değişti

- WDA starts only for Appium, MCP, REST automation and Inspector. Manual input pauses while automation owns the device, and closing a viewer leaves automation running. MCP adds the device UDID to iOS capabilities.
- WDA yalnızca Appium, MCP, REST otomasyonu ve Inspector için başlar. Otomasyon cihazı kullanırken manuel giriş durur; izleme ekranını kapatmak otomasyonu durdurmaz. MCP, iOS capability'lerine cihaz UDID'sini ekler.

### Fixed / Düzeltildi

- Fast scrolling on physical iPhones no longer leaves a smaller copy of the screen in the top-left corner: pictures the device scales down to sizes such as 720x1280 are now read correctly.
- Fiziksel iPhone'larda hızlı kaydırma artık ekranın küçük bir kopyasını sol üst köşede bırakmıyor: cihazın 720x1280 gibi boyutlara küçülttüğü kareler artık doğru okunuyor.
- `DELETE /api/v1/user/devices/{serial}` responds instead of hanging, and `POST /api/v1/user/devices` works for users without ADB keys.
- `DELETE /api/v1/user/devices/{serial}` artık askıda kalmadan yanıt veriyor; `POST /api/v1/user/devices` ADB anahtarı olmayan kullanıcılarda da çalışıyor.
- **Open link or deeplink** sends the URL to the device again.
- **Open link or deeplink** URL'yi yeniden cihaza gönderiyor.

## [0.19.0] — 2026-12-17

### Added / Eklendi

- Admins can open Usage at `/usage`, expand individual log entries and clear all stored logs after confirmation.
- Yöneticiler `/usage` üzerinden kullanım verilerine erişebilir, log satırlarının detayını açabilir ve onay vererek kayıtlı tüm logları silebilir.

### Changed / Değişti

- Android and iOS screen quality adapts to the connection. The previous stream stays active until the next encoder has a usable frame. Stalled native iOS streams can switch to WDA.
- Android ve iOS görüntü kalitesi bağlantıya göre otomatik ayarlanır. Yeni yayın görüntü verene kadar önceki yayın korunur. iOS görüntüsü takıldığında WDA devreye girebilir.
- The log viewer shows device names when available and counts matching warnings, errors and fatal events across pages. New INFO events are excluded from log storage.
- Log ekranı bilinen cihaz adlarını gösterir ve tüm sayfalardaki eşleşen WARN, ERROR ve FATAL kayıtlarını sayar. Yeni INFO kayıtları saklanmaz.

### Fixed / Düzeltildi

- Opening or refreshing `/log` loads the admin viewer. Releasing a device returns to Devices even after visiting Logs or Usage.
- `/log` açıldığında veya yenilendiğinde yönetici ekranı yüklenir. Logs veya Usage üzerinden geçilse bile cihaz bırakıldığında cihaz listesine dönülür.

## [0.18.1] — 2026-12-17

### Fixed / Düzeltildi

- Opening or refreshing the admin log viewer at `/log` or `/log/` now loads the UI without an HTTP 500 error.
- Yönetici log ekranı artık `/log` veya `/log/` adresinden açıldığında ya da yenilendiğinde HTTP 500 hatası vermiyor.

## [0.18.0] — 2026-12-17

### Added / Eklendi

- Admins can search and export recent service and device logs at `/log`. Log entries expire after seven days.
- Yöneticiler son yedi güne ait servis ve cihaz loglarını `/log` ekranından arayabilir ve dışa aktarabilir.

### Fixed / Düzeltildi

- Prevent duplicate ADB keys, improve Android remote control and MCP session recovery, and ignore expired reservations from earlier sessions.
- Yinelenen ADB anahtarları engellendi. Android uzaktan kontrolü ve MCP oturum kurtarma iyileştirildi. Eski rezervasyonların yeni oturumları kapatması önlendi.
- Recover stalled iOS video streams, isolate native capture crashes, and improve WDA, USB tunnel and device version handling.
- Takılan iOS yayınları için kurtarma eklendi. Görüntü yakalama ayrı sürece taşındı. WDA bağlantısı, USB tüneli ve sürüm tespiti iyileştirildi.

### Changed / Değişti

- macOS Compose binds MongoDB and internal messaging ports to loopback. Check external integrations before upgrading.
- macOS Compose artık MongoDB ve iç mesajlaşma portlarını yalnızca yerel erişime açıyor. Güncelleme öncesi harici entegrasyonları kontrol edin.

## [0.17.3] — 2026-12-16

### Fixed / Düzeltildi

- Fixed devices staying in "Preparing" after Homebrew upgrades Node.js while a provider is running. Providers now start device workers with the Node.js on `PATH` when the original binary has been removed.
- Provider çalışırken Homebrew Node.js'i güncellediğinde cihazların "Preparing" durumunda kalması düzeltildi. Eski Node.js dosyası silinmişse provider artık cihaz süreçlerini `PATH` üzerindeki Node.js ile başlatıyor.

## [0.17.2] — 2026-12-16

### Fixed / Düzeltildi

- Fixed upside-down native iOS video when reconnecting in the opposite landscape direction. Mercury now reads the actual rotation angle from WebDriverAgent.
- iOS cihaz diğer yatay yöne döndürüldüğünde yeniden bağlantıda görüntünün baş aşağı gelmesi düzeltildi. Mercury artık WebDriverAgent’tan gerçek dönüş açısını alıyor.

## [0.17.1] — 2026-12-16

### Fixed / Düzeltildi

- Fixed taps and swipes landing in the wrong place when an iOS app rotates. Mercury now converts both gesture endpoints to native screen coordinates in either landscape orientation and upside-down portrait.
- iOS uygulamalarında ekran döndüğünde dokunma ve kaydırmaların yanlış noktaya gitmesi düzeltildi. Mercury artık her iki yatay yönde ve ters dikey modda hareketin başlangıç ve bitiş noktalarını cihazın ekran koordinatlarına dönüştürüyor.
- Fixed missed taps after the iOS provider starts in landscape. The browser now receives consistent display dimensions and refreshes orientation on reconnect and after rotation.
- iOS servisi yatay modda başladığında dokunmaların yanlış algılanması düzeltildi. Ekran ölçüleri artık başlangıç yönünden bağımsız olarak kaydediliyor. Yeniden bağlanınca ve ekran döndüğünde yön bilgisi daha hızlı güncelleniyor.

## [0.17.0] — 2026-12-16

### Changed / Değiştirildi

- The device list now shows model images, with phone and tablet illustrations for unrecognized models. Updated cards, search, statistics and navigation make the current user, booking end time and device actions easier to find.
- Cihaz listesinde modele özel görseller, tanınmayan modellerde telefon ve tablet çizimleri gösteriliyor. Kartlar, arama, istatistikler ve gezinme alanı yenilendi. Kullanıcı, rezervasyon bitişi ve cihaz işlemleri kartlarda daha kolay görülebiliyor.
- The macOS iOS provider now targets 30 FPS for WDA capture and up to 60 FPS for native mirroring. Use `IOS_SCREEN_FRAME_RATE` and `IOS_SCREEN_MIRROR_FRAME_RATE` to customize these limits independently of Android.
- macOS iOS sağlayıcısında WDA görüntüsü için 30 FPS, yerel ekran yansıtma için en fazla 60 FPS hedefleniyor. Bu sınırlar Android’den bağımsız olarak `IOS_SCREEN_FRAME_RATE` ve `IOS_SCREEN_MIRROR_FRAME_RATE` ile ayarlanabilir.

### Fixed / Düzeltildi

- Mercury taps and swipes on the main iOS display use screen coordinates directly, avoiding repeated accessibility queries. WebDriverAgent checks for gesture completion more frequently and Mercury logs swipe duration. The build cache tracks the bundled WDA patch.
- Mercury, iOS ana ekranındaki dokunma ve kaydırmalarda ekran koordinatlarını doğrudan kullanarak tekrarlanan erişilebilirlik sorgularını önlüyor. WebDriverAgent hareketin tamamlanmasını daha sık kontrol ediyor. Kaydırma süresi kaydediliyor ve WDA yaması değiştiğinde derleme önbelleği yenileniyor.
- Reduced iOS video delay with low-latency VideoToolbox encoding, more even frame pacing and direct browser rendering at source resolution, including rotated screens.
- Düşük gecikmeli VideoToolbox kodlaması, daha düzenli kare iletimi ve döndürülmüş ekranlar dahil tarayıcıda kaynak çözünürlüğünde doğrudan çizim ile iOS görüntü gecikmesi azaltıldı.

## [0.16.0] — 2026-12-16

### Added / Eklendi

- Built-in MCP server at `/api/v1/mcp`: GitHub Copilot, Claude, Cursor and other MCP clients can list devices, reserve them for a run, get the remote connect URL, release them, and read Builds and (for admins) usage history, using the same access token as the REST API. `connect_device` also returns ready Appium capabilities, so together with [Appium MCP](https://github.com/appium/appium-mcp) an assistant can reserve a device, drive the app, and write the test. Setup: [AI Assistants (MCP)](docs/mcp.md).
- `/api/v1/mcp` adresinde yerleşik MCP sunucusu: GitHub Copilot, Claude, Cursor ve diğer MCP istemcileri REST API ile aynı erişim token'ıyla cihazları listeleyebiliyor, run için ayırabiliyor, uzak bağlantı adresini alabiliyor, cihazları bırakabiliyor; Builds geçmişini ve (admin için) kullanım geçmişini okuyabiliyor. `connect_device` hazır Appium capability'lerini de döndüğü için [Appium MCP](https://github.com/appium/appium-mcp) ile birlikte asistan cihazı ayırıp uygulamayı kullanabiliyor ve testi yazabiliyor. Kurulum: [AI Assistants (MCP)](docs/mcp.md).

### Changed / Değiştirildi

- Packages from [appium/appium-ios](https://github.com/appium/appium-ios) updated. WebDriverAgent 17.2.3 → 17.3.2: W3C key actions treat numpad keys like the keys they stand for, elements with an empty frame skip the accessibility visibility and hit tests, and a reused xctestrun file no longer keeps stale `USE_IP` and `MAX_HTTP_REQUEST_BODY_SIZE` values. `appium-ios-remotexpc` 6.2.3 → 6.2.6 (also the version `mercury update` installs for the RemoteXPC tunnel): parses XML plist integers past 2^53 and in hex exactly. `axios` (used by the Appium packages) 1.18.1 → 1.22.0, which fixes known security issues and meets the version `appium-ios-remotexpc` needs.
- [appium/appium-ios](https://github.com/appium/appium-ios) paketleri güncellendi. WebDriverAgent 17.2.3 → 17.3.2: W3C key action'larında numpad tuşları karşılık geldikleri tuşlar gibi davranıyor, boş çerçeveli elemanlar erişilebilirlik görünürlük ve hit testlerini atlıyor, yeniden kullanılan xctestrun dosyası artık eski `USE_IP` ve `MAX_HTTP_REQUEST_BODY_SIZE` değerlerini taşımıyor. `appium-ios-remotexpc` 6.2.3 → 6.2.6 (`mercury update`'in RemoteXPC tüneli için kurduğu sürüm de bu): 2^53'ten büyük ve hex XML plist tamsayılarını doğru okuyor. Appium paketlerinin kullandığı `axios` 1.18.1 → 1.22.0: bilinen güvenlik açıklarını kapatıyor ve `appium-ios-remotexpc`'nin istediği sürümü karşılıyor.

## [0.15.0] — 2026-12-10

### Added / Eklendi

- The iPhone Duo simulator turns while it is open too: the device panel has Rotate left and Rotate right buttons under Fold, and the Portrait and Landscape buttons work on it. WebDriverAgent cannot rotate the Duo's inner screen (it fails with "Unable To Rotate Device"), so Mercury turns it with AXe and the screen stream and touches follow; the closed Duo still turns through WebDriverAgent. Mercury also reads the open Duo's orientation from AXe, so the stream follows when an app rotates the screen by itself (for example a full-screen video).
- iPhone Duo simülatörü açıkken de dönüyor: cihaz panelinde Katlama'nın altında Sola döndür ve Sağa döndür butonları var, Dikey ve Yatay butonları da Duo'da çalışıyor. WebDriverAgent Duo'nun iç ekranını döndüremiyor ("Unable To Rotate Device" hatası veriyor); bu yüzden Mercury iç ekranı AXe ile döndürüyor, ekran akışı ve dokunmalar da buna uyuyor. Kapalı Duo eskisi gibi WebDriverAgent ile dönüyor. Mercury açık Duo'nun yönünü de AXe'den okuyor; böylece bir uygulama ekranı kendisi döndürdüğünde (örneğin tam ekran video) akış da dönüyor.

### Fixed / Düzeltildi

- Simulators install a Development, Ad Hoc or Enterprise `.ipa` built for real devices. Xcode 27 rejected it with "Needs to Be Updated" and the upload panel only showed `INSTALL_ERROR_UNKNOWN`; Mercury now converts the device build for the simulator (`vtool` + ad hoc signing) and installs it again. Builds that cannot be converted, such as encrypted App Store and TestFlight builds, and signing or package errors are explained in the upload panel instead of showing the error code.
- Simülatörler, gerçek cihazlar için alınmış Development, Ad Hoc veya Enterprise `.ipa`'yı kuruyor. Xcode 27 bunu "Needs to Be Updated" hatasıyla reddediyordu ve yükleme paneli yalnızca `INSTALL_ERROR_UNKNOWN` gösteriyordu; Mercury artık cihaz build'ini simülatör için dönüştürüp (`vtool` + ad-hoc imza) yeniden kuruyor. Dönüştürülemeyen build'ler (şifreli App Store ve TestFlight build'leri gibi), imza ve paket hataları yükleme panelinde hata kodu yerine açıklamayla gösteriliyor.

## [0.14.6] — 2026-12-10

### Changed / Değiştirildi

- Packages from [appium/appium-ios](https://github.com/appium/appium-ios) updated. WebDriverAgent 17.2.1 → 17.2.3: packaging only, no WDA code changes. `appium-ios-remotexpc` 6.2.1 → 6.2.3 (also the version `mercury update` installs for the RemoteXPC tunnel): writes 4-byte binary plist UIDs with the right length marker; brings `appium-ios-tuntap` 3.1.3. `@appium/media-proxy` 1.2.0 → 1.3.0: optional VA-API hardware encoding on Linux.
- [appium/appium-ios](https://github.com/appium/appium-ios) paketleri güncellendi. WebDriverAgent 17.2.1 → 17.2.3: yalnızca paketleme değişikliği, WDA kodunda değişiklik yok. `appium-ios-remotexpc` 6.2.1 → 6.2.3 (`mercury update`'in RemoteXPC tüneli için kurduğu sürüm de bu): 4 baytlık binary plist UID'lerini doğru uzunluk işaretiyle yazıyor; `appium-ios-tuntap` 3.1.3 ile geliyor. `@appium/media-proxy` 1.2.0 → 1.3.0: Linux'ta isteğe bağlı VA-API donanım kodlaması.

### Fixed / Düzeltildi

- iOS devices no longer stay in "Preparing" after their worker crashes. The provider waited for the usbmux port relay to close before restarting the worker, but the relay keeps unread client sockets open forever once their device tunnel fails, so the restart never happened and the device stayed in Preparing until it was unplugged. Stopping a relay now destroys its client sockets and gives up after 5 seconds.
- A deliberate WDA restart (for example after the screen stream stalls) no longer kills the iOS device worker. The WDA MJPEG watcher stops counting reconnect attempts while WDA restarts and reconnects with a fresh budget once it is back, or after 2 minutes if the restart hangs.
- When WebDriverAgent ends on its own (seen after about 24–26 hours of running), the iOS device worker now restarts WDA in place instead of exiting and dropping the user's session. A WDA that exits within a minute of starting is still left to the worker restart, so a broken runner cannot restart in a loop.
- A usbmux port relay that fails before it is ready, or whose partner relay fails, now releases its port. Previously the retry for that device failed with `EADDRINUSE` until the provider was restarted.
- Settings › Usage no longer accepts a start or end time in the future. Future days are disabled in the date picker, and a future value typed by hand is set back to the current time.
- iOS cihazlar, worker süreçleri çöktükten sonra artık "Preparing" durumunda takılı kalmıyor. Provider, worker'ı yeniden başlatmadan önce usbmux port relay'inin kapanmasını bekliyordu; ancak cihaz tüneli kurulamadığında relay okunmamış istemci soketlerini sonsuza dek açık tutuyordu. Bu yüzden yeniden başlatma hiç gerçekleşmiyor, cihaz USB'den çıkarılana kadar Preparing'de kalıyordu. Relay durdurulurken artık istemci soketleri kapatılıyor ve en geç 5 saniye sonra devam ediliyor.
- Bilinçli bir WDA yeniden başlatması (örneğin ekran akışı donduğunda) artık iOS cihaz worker'ını öldürmüyor. WDA MJPEG izleyicisi, WDA yeniden başlarken bağlantı denemelerini saymıyor ve WDA geri geldiğinde (yeniden başlatma takılırsa en geç 2 dakika sonra) taze bir deneme hakkıyla yeniden bağlanıyor.
- WebDriverAgent kendiliğinden kapandığında (yaklaşık 24–26 saat çalıştıktan sonra görüldü) iOS cihaz worker'ı artık kapanıp kullanıcının oturumunu düşürmek yerine WDA'yı yerinde yeniden başlatıyor. Başladıktan sonraki bir dakika içinde kapanan bir WDA yine worker yeniden başlatmasına bırakılıyor; böylece bozuk bir runner döngüye girmiyor.
- Hazır olmadan hata veren ya da eşi hata veren bir usbmux port relay'i artık portunu serbest bırakıyor. Önceden o cihaz için yapılan yeniden denemeler, provider yeniden başlatılana kadar `EADDRINUSE` ile başarısız oluyordu.
- Ayarlar › Kullanım artık gelecekte bir başlangıç veya bitiş zamanı kabul etmiyor. Tarih seçicide gelecek günler devre dışı; elle yazılan gelecek bir değer şimdiki zamana çekiliyor.

## [0.14.5] — 2026-12-08

### Fixed / Düzeltildi

- Settings › Usage now records sessions. 0.14.4 added the processor hooks only to the compiled `lib/units/processor/index.js`; the Docker image compiles `index.ts` over it, so the released processor never wrote a usage record. The hooks are now in `index.ts`. The tab also keeps its end time at "now" until it is edited, so sessions started after the tab was opened appear on the next refresh.
- Ayarlar › Kullanım artık oturumları kaydediyor. 0.14.4 processor kancalarını yalnızca derlenmiş `lib/units/processor/index.js` dosyasına eklemişti; Docker imajı `index.ts`'yi derleyip onun üzerine yazdığı için yayınlanan processor hiç kullanım kaydı yazmıyordu. Kancalar artık `index.ts`'de. Sekme ayrıca bitiş zamanı elle değiştirilene kadar "şimdi"yi kullanıyor; sekme açıldıktan sonra başlayan oturumlar bir sonraki yenilemede görünüyor.

## [0.14.4] — 2026-12-08

### Added / Eklendi

- Settings › Usage (admins only) shows which user used which device and for how long, like the external Mercury Usage Monitor but without reading Docker logs over SSH. The processor records a session when a device joins a user's group and closes it on leave, when another user takes the device, or when the device disappears. The tab filters by time range, machine IP, user and device, shows totals, a user + device summary and the session list, exports CSV, and lets admins delete single records or every completed record matching the filters. API: `GET/DELETE /api/v1/usage`, `DELETE /api/v1/usage/{id}`.
- Ayarlar › Kullanım (yalnızca adminler) hangi kullanıcının hangi cihazı ne kadar kullandığını gösteriyor; harici Mercury Usage Monitor'e benzer ama Docker loglarını SSH ile okumuyor. Processor, cihaz bir kullanıcının grubuna girdiğinde oturum açıyor; cihaz bırakıldığında, başka bir kullanıcı aldığında veya cihaz kaybolduğunda kapatıyor. Sekme zaman aralığı, makine IP'si, kullanıcı ve cihaza göre filtreliyor; toplamları, kullanıcı + cihaz özetini ve oturum listesini gösteriyor, CSV indiriyor ve adminlerin tek kaydı ya da filtrelere uyan tüm tamamlanmış kayıtları silmesine izin veriyor. API: `GET/DELETE /api/v1/usage`, `DELETE /api/v1/usage/{id}`.

## [0.14.3] — 2026-12-07

### Fixed / Düzeltildi

- WebDriverAgent no longer keeps taking screenshots after the viewer leaves. Closing the screen of an iOS device that streams through WDA MJPEG (iOS 26 and older, simulators, or an iOS 27 device after a fallback) left the connection to WDA's MJPEG server open: `postman-request` only closes it on `abort()`. WDA then kept capturing and encoding the screen for nobody until it restarted, ~4 MB/s on an iPhone 17 Pro, which also kept XCTest busy for the next touches. The same happened on every tab hide/show and stall recovery.
- WebDriverAgent artık izleyici ayrıldıktan sonra ekran görüntüsü almaya devam etmiyor. WDA MJPEG ile akan bir iOS cihazın (iOS 26 ve öncesi, simülatörler veya MJPEG'e düşmüş bir iOS 27 cihaz) ekranı kapatıldığında WDA'nın MJPEG sunucusuna olan bağlantı açık kalıyordu: `postman-request` bağlantıyı yalnızca `abort()` ile kapatıyor. WDA da ekranı kimse için yakalayıp kodlamaya devam ediyordu (bir iPhone 17 Pro'da ~4 MB/sn) ve bu, sonraki dokunuşlarda XCTest'i de meşgul ediyordu. Aynısı her sekme gizleme/gösterme ve donma kurtarmasında da oluyordu.
- The iOS provider log no longer grows by hundreds of MB a day. WebDriverAgent's output is written to it for as long as WDA runs, and the iPhone Duo simulator logs `CVPixelBufferCreate returned err -6680` for every MJPEG frame (the frames are still produced); together with the leak above this wrote ~350 MB a day. A WDA line that repeats within 60 s is now counted instead of written again, and a deploy carries over only the last 50 MB of each provider log.
- iOS provider logu artık günde yüzlerce MB büyümüyor. WebDriverAgent'ın çıktısı WDA çalıştığı sürece bu loga yazılıyor ve iPhone Duo simülatörü her MJPEG karesinde `CVPixelBufferCreate returned err -6680` yazıyor (kareler yine de üretiliyor); yukarıdaki sızıntıyla birlikte bu günde ~350 MB ediyordu. 60 sn içinde tekrarlanan bir WDA satırı artık yeniden yazılmak yerine sayılıyor; deploy her provider logunun yalnızca son 50 MB'ını taşıyor.

## [0.14.2] — 2026-12-07

### Changed / Değiştirildi

- WebDriverAgent 17.2.0 → 17.2.1: `GET /wda/screen` retries a stale status bar lookup. `appium-ios-remotexpc` 6.2.0 → 6.2.1 (also the version `mercury update` installs for the RemoteXPC tunnel): rejects malformed XPC message lengths and encodes negative bigints as int64.
- WebDriverAgent 17.2.0 → 17.2.1: `GET /wda/screen` eskimiş durum çubuğu sorgusunu yeniden deniyor. `appium-ios-remotexpc` 6.2.0 → 6.2.1 (`mercury update`'in RemoteXPC tüneli için kurduğu sürüm de bu): hatalı XPC mesaj uzunluklarını reddediyor ve negatif bigint'leri int64 olarak kodluyor.

### Fixed / Düzeltildi

- iOS 27+ devices keep their native screen stream while the screen is still. The device sends no frames for many seconds when nothing moves (11 s gaps were measured on an iPhone 17), and the stream was treated as stalled after 10 s and replaced by WDA MJPEG for the rest of the session: lower resolution, about 70–100 ms more delay after each touch, and WebDriverAgent taking screenshots again. After 10 s of silence the worker now asks the device's media-stream server, over the same tunnel, whether the stream is still running, and only falls back when it is not or the tunnel does not answer within 5 s.
- iOS 27+ cihazlar ekran sabitken yerel ekran akışını artık kaybetmiyor. Cihaz, ekranda hareket yokken saniyelerce kare göndermiyor (bir iPhone 17'de 11 sn'lik boşluklar ölçüldü); akış 10 sn sonra donmuş sayılıp oturumun geri kalanında WDA MJPEG ile değiştiriliyordu: daha düşük çözünürlük, her dokunuştan sonra yaklaşık 70–100 ms ek gecikme ve WebDriverAgent'ın yeniden ekran görüntüsü alması. Worker artık 10 sn sessizlikten sonra aynı tünel üzerinden cihazın media-stream sunucusuna akışın hâlâ çalışıp çalışmadığını soruyor ve yalnızca akış çalışmıyorsa ya da tünel 5 sn içinde yanıt vermezse geri düşüyor.

## [0.14.1] — 2026-12-04

### Fixed / Düzeltildi

- iOS 27+ devices no longer lose the native screen stream for good when their RemoteXPC tunnel goes stale. The device then resets every connection into the tunnel (`read ECONNRESET`) and the viewer fell back to WDA MJPEG until the tunnel was restarted by hand. The device worker now asks Mercury's new tunnel daemon to recreate the tunnels and retries once; the daemon also recreates a tunnel whose forwarder dies. `mercury update` installs the new daemon and asks for the sudo password once. `mercury ios-tunnel status` no longer reports a running tunnel as not installed when it cannot use sudo.
- iOS 27+ cihazlar, RemoteXPC tünelleri bozulduğunda yerel ekran akışını artık kalıcı olarak kaybetmiyor. Bu durumda cihaz tünelin içinden gelen her bağlantıyı sıfırlıyordu (`read ECONNRESET`) ve görüntüleyici, tünel elle yeniden başlatılana kadar WDA MJPEG'de kalıyordu. Worker artık Mercury'nin yeni tünel daemon'undan tünelleri yeniden kurmasını isteyip bir kez daha deniyor; daemon forwarder'ı ölen tüneli de yeniden kuruyor. `mercury update` yeni daemon'u kurar ve bir kez sudo şifresini sorar. `mercury ios-tunnel status` sudo kullanamadığında çalışan tüneli artık "kurulu değil" olarak göstermiyor.

## [0.14.0] — 2026-12-04

### Added / Eklendi

- Booted iOS simulators are listed as "<name> (Simulator)" when `IOS_ALLOW_SIMULATORS=1`. The iPhone Duo simulator gets Fold buttons (Closed, Partially open, Fully open); while it is open, its inner screen is shown and controlled through [AXe](https://github.com/cameroncooke/AXe), which has to be installed on the Mac (`brew tap cameroncooke/axe && brew install cameroncooke/axe/axe`), at about 3–4 fps. See docs/ios-setup.md.
- `IOS_ALLOW_SIMULATORS=1` ile açık iOS simülatörleri "<ad> (Simulator)" olarak listeleniyor. iPhone Duo simülatörüne Katlama butonları geldi (Kapalı, Yarı açık, Tam açık); açıkken iç ekranı Mac'e kurulması gereken [AXe](https://github.com/cameroncooke/AXe) ile yaklaşık 3–4 fps gösteriliyor ve kontrol ediliyor (`brew tap cameroncooke/axe && brew install cameroncooke/axe/axe`). Ayrıntılar docs/ios-setup.md'de.

### Fixed / Düzeltildi

- Installing an app on iOS works again: devices take a signed `.ipa` (installed with `xcrun devicectl`), simulators a `.zip` with the simulator `.app`. Signing, architecture and package errors are reported as such, and the upload panel explains which file to upload.
- iOS'ta uygulama yükleme yeniden çalışıyor: cihazlar imzalı `.ipa` (`xcrun devicectl` ile kuruluyor), simülatörler simülatör `.app`'ini içeren `.zip` alıyor. İmzalama, mimari ve paket hataları ayrı ayrı bildiriliyor; yükleme paneli hangi dosyanın yükleneceğini açıklıyor.

## [0.13.1] — 2026-12-04

### Changed / Değiştirildi

- `mercury ios-auto` and `mercury update` now install the RemoteXPC tunnel for the native iOS 27+ screen stream, or update it to the pinned `appium-ios-remotexpc` version, asking for the sudo password when needed; without a terminal they print a warning instead of failing. When an iOS 27 device falls back to WDA MJPEG because the tunnel is missing, the provider log now says so and how to fix it.
- `mercury ios-auto` ve `mercury update` artık yerel iOS 27+ ekran akışı için RemoteXPC tünelini kuruyor ya da sabitlenen `appium-ios-remotexpc` sürümüne güncelliyor; gerektiğinde sudo şifresini soruyor. Terminal yoksa hata vermek yerine uyarı yazıyor. Tünel eksik olduğu için WDA MJPEG'e düşen iOS 27 cihazlarda provider logu artık bunu ve nasıl düzeltileceğini yazıyor.

## [0.13.0] — 2026-12-04

### Added / Eklendi

**Native screen stream for iOS 27+** — iOS 27 devices now stream their screen through CoreDevice, the same path Xcode's device mirroring uses, instead of WebDriverAgent screenshots. The HEVC stream arrives over a RemoteXPC tunnel (`appium-ios-remotexpc` 6.2.0) and is converted to H.264 for the existing WebRTC viewer (`@appium/media-proxy` 1.2.0). The viewer gets the full-resolution screen at up to 30 fps instead of about 10 fps at reduced quality, cropped to the screen itself (iPhone 17: 1206×2624, iPad (A16): 1640×2360), so the frame padding stays out of the picture and touches land where they are shown. iPads that switch picture sizes without a keyframe stay clean (fixed upstream in appium/appium-ios#268). WebDriverAgent no longer takes screenshots for the viewer, which removes that load from XCTest. Install the tunnel once with `mercury ios-tunnel install` (asks for the sudo password). iOS 26 and older devices, or hosts without the tunnel, keep using WDA MJPEG automatically. A watched iOS 27 device uses about three quarters of one CPU core while its screen moves (measured on an iPad (A16)), and almost none while it is still or its tab is hidden.

**iOS 27+ için yerel ekran akışı** — iOS 27 cihazlar artık ekranlarını WebDriverAgent ekran görüntüleri yerine CoreDevice üzerinden, Xcode'un cihaz yansıtmasıyla aynı yoldan aktarıyor. HEVC akışı bir RemoteXPC tüneli üzerinden geliyor (`appium-ios-remotexpc` 6.2.0) ve mevcut WebRTC görüntüleyici için H.264'e çevriliyor (`@appium/media-proxy` 1.2.0). Görüntüleyici, düşük kalitede yaklaşık 10 fps yerine tam çözünürlükte 30 fps'e kadar görüntü alıyor. Görüntü ekranın kendisine kırpılıyor (iPhone 17: 1206×2624, iPad (A16): 1640×2360); böylece karedeki dolgu görüntüye girmiyor ve dokunmalar gösterilen yere gidiyor. Anahtar kare olmadan görüntü boyutu değiştiren iPad'lerde görüntü artık bozulmuyor (upstream'de appium/appium-ios#268 ile düzeltildi). WebDriverAgent artık izleyici için ekran görüntüsü almıyor; bu yük XCTest'in üzerinden kalkıyor. Tünel bir kez `mercury ios-tunnel install` ile kurulur (sudo şifresini sorar). iOS 26 ve öncesi cihazlar veya tüneli olmayan host'lar otomatik olarak WDA MJPEG kullanmaya devam eder. İzlenen bir iOS 27 cihaz, ekranı hareket ederken bir CPU çekirdeğinin yaklaşık dörtte üçünü kullanıyor (iPad (A16) üzerinde ölçüldü); ekran dururken veya sekmesi gizliyken neredeyse hiç kullanmıyor.

- New provider default `IOS_SCREEN_CAPTURE_MODE=native`; `auto` now tries the native stream before USB mirroring. `IOS_SCREEN_NATIVE_BITRATE` (default 4 Mbps) sets the stream bitrate, and `IOS_SCREEN_MIRROR_FRAME_RATE` also caps its frame rate.
- Yeni provider varsayılanı `IOS_SCREEN_CAPTURE_MODE=native`; `auto` artık USB yansıtmadan önce yerel akışı deniyor. `IOS_SCREEN_NATIVE_BITRATE` (varsayılan 4 Mbps) akışın bit hızını belirliyor, `IOS_SCREEN_MIRROR_FRAME_RATE` de kare hızını sınırlıyor.

## [0.12.3] — 2026-12-04

### Changed / Değiştirildi

- iOS devices with a cached WebDriverAgent build no longer wait for the shared build lock, so one device's build never delays the others. On a 5-device host the lock wait was adding up to about 2.5 seconds per device. Touching the WDA project file without changing it (for example, copying it with new timestamps) no longer forces a rebuild; editing it still does.
- WebDriverAgent önbelleği olan iOS cihazlar artık ortak derleme kilidini beklemiyor; bir cihazın derlemesi diğerlerini geciktirmiyor. 5 cihazlı bir host'ta kilit beklemesi cihaz başına yaklaşık 2,5 saniyeye kadar ekliyordu. WDA proje dosyasına içeriği değişmeden dokunulması (örneğin yeni zaman damgasıyla kopyalanması) artık yeniden derlemeye yol açmıyor; dosyanın düzenlenmesi ise hâlâ yol açıyor.

## [0.12.2] — 2026-12-04

### Changed / Değiştirildi

- iOS devices start faster and in parallel. WebDriverAgent is now built once per device with `xcodebuild build-for-testing` and cached; later starts and recoveries launch it with `test-without-building` instead of rebuilding. Only the build step waits for other devices, not the launch. In a two-simulator test, both were ready in 9 seconds from the cache. The cache is rebuilt when the WDA version, Xcode, or signing settings change, or once when a cached build fails to start. Set `IOS_WDA_FORCE_BUILD=1` to restore the previous always-rebuild behaviour.
- iOS cihazlar artık daha hızlı ve paralel açılıyor. WebDriverAgent her cihaz için bir kez `xcodebuild build-for-testing` ile derlenip önbelleğe alınıyor; sonraki açılış ve kurtarmalar yeniden derlemek yerine `test-without-building` ile başlıyor. Diğer cihazları yalnızca derleme adımı bekliyor, başlatma beklemiyor. İki simülatörlü testte ikisi de önbellekten 9 saniyede hazır oldu. WDA sürümü, Xcode veya imzalama ayarı değişince ya da önbellekteki derleme başlamazsa bir kez yeniden derleniyor. Eski her seferinde derleme davranışı için `IOS_WDA_FORCE_BUILD=1` kullanılabilir.

## [0.12.1] — 2026-12-01

### Fixed / Düzeltildi

- WDA signing from `~/.mercury-farm/.ios-provider.env` now applies on a clean install. The iOS provider only read the copy carried over from a previous runtime, so without one every WebDriverAgent build failed with "Signing for WebDriverAgentRunner requires a development team". `mercury ios-auto` now copies the install-root file into the runtime, and `mercury ios` falls back to it.
- `~/.mercury-farm/.ios-provider.env` içindeki WDA imzalama ayarı artık temiz kurulumda da uygulanıyor. iOS provider yalnızca önceki runtime'dan taşınan kopyayı okuduğu için, o kopya yoksa tüm WebDriverAgent derlemeleri "Signing for WebDriverAgentRunner requires a development team" hatasıyla başarısız oluyordu. `mercury ios-auto` artık kurulum klasöründeki dosyayı runtime'a kopyalıyor, `mercury ios` da bu dosyaya geri düşüyor.

## [0.12.0] — 2026-12-01

### Changed / Değiştirildi

**WebDriverAgent 17.2.0 from appium/appium-ios** — WebDriverAgent development moved from `appium/WebDriverAgent` to the `appium/appium-ios` monorepo. The `WebDriverAgent` git submodule is replaced by `scripts/fetch-wda.sh`, which downloads the pinned `appium-webdriveragent` npm release (`config.wdaVersion` in `package.json`) for release bundles and iOS provider deploys. A weekly workflow opens a PR when a newer WDA is published. Updates the bundled iOS control service from 16.15.3 to 17.2.0, including W3C key action modifiers and special keys.

**appium/appium-ios üzerinden WebDriverAgent 17.2.0** — WebDriverAgent geliştirmesi `appium/WebDriverAgent` deposundan `appium/appium-ios` monorepo'suna taşındı. `WebDriverAgent` git submodule'ü kaldırıldı; yerine release paketleri ve iOS provider deploy'ları için sabitlenmiş `appium-webdriveragent` npm sürümünü (`package.json` içindeki `config.wdaVersion`) indiren `scripts/fetch-wda.sh` geldi. Yeni bir WDA sürümü yayımlandığında haftalık bir workflow PR açar. Paketlenen iOS kontrol servisi 16.15.3'ten 17.2.0'a güncellendi; W3C tuş eylemlerinde modifier ve özel tuş desteği de buna dahil.

- Faster element lookups with WebDriverAgent 17.2.0 (about 2× for a single lookup, about 6× for many matches in a simulator benchmark), which speeds up Appium automation against farm devices. The device element tree is now requested without `customActions`, making it about 17% faster.
- Öğe aramaları WebDriverAgent 17.2.0 ile hızlandı (simülatör ölçümünde tekil aramada yaklaşık 2 kat, çok sonuçlu aramada yaklaşık 6 kat); bu, farm cihazlarında çalışan Appium otomasyonunu hızlandırır. Cihaz öğe ağacı artık `customActions` olmadan istendiği için yaklaşık %17 daha hızlı.

### Fixed / Düzeltildi

- Arrow keys now move the text cursor on iPhone and iPad, and Escape is sent to the device. Apple TV keeps its remote button mapping.
- Ok tuşları artık iPhone ve iPad'de metin imlecini hareket ettiriyor, Escape tuşu da cihaza gönderiliyor. Apple TV'nin kumanda tuşu eşlemesi değişmedi.

## [0.11.1] — 2026-12-01

### Fixed / Düzeltildi

- Preserve iOS swipe coordinates, duration and landscape orientation, including scrolling a selected iPad pane; serialize in-flight gestures.
- Wait for device ownership before opening interactive screens and recover transient screen connections with bounded retries. Preparing iOS workers are no longer offered as available.
- Reply immediately when remote connection startup fails; recover unexpectedly terminated workers and avoid duplicate port release during concurrent cleanup.
- Tolerate brief USB re-enumeration, fall back after experimental USB capture failures, ignore stale capture callbacks and invalidate cached video frames when the codec changes. WDA MJPEG remains the stable default.
- iOS kaydırmalarında koordinat, süre ve yatay ekran yönü korunur; iPad'de seçilen panel kaydırılır. Bağlantı toparlanması, cihaz hazırlık durumu, worker yeniden başlatma ve görüntü kaynağı geçişleri düzeltildi.

## [0.11.0] — 2026-11-17

### Changed / Değiştirildi

**WebDriverAgent 16.15.3** — Updated the bundled iOS control service to stable WebDriverAgent 16.15.3. Includes upstream fixes for cleaning up app-under-test launches after session deletion, a standalone `/health` route, binding the MJPEG server to the `USE_IP` address, skipping accessibility idle checks for WebKit services and reporting geometry for the selected display, plus a new `asAppUnderTest` flag for `/wda/apps/launch`.

**WebDriverAgent 16.15.3** — Paketlenen iOS kontrol servisi kararlı WebDriverAgent 16.15.3 sürümüne güncellendi. Oturum silindikten sonra test edilen uygulama başlatmalarının temizlenmesi, bağımsız `/health` rotası, MJPEG sunucusunun `USE_IP` adresine bağlanması, WebKit servisleri için erişilebilirlik boşta bekleme kontrollerinin atlanması ve seçili ekranın geometrisinin raporlanması için düzeltmeler; ayrıca `/wda/apps/launch` için yeni `asAppUnderTest` bayrağı içerir.

### Fixed / Düzeltildi

**iOS devices no longer get stuck in Preparing (status 6) after a worker restart / iOS cihazlar worker yeniden başlatması sonrası artık Preparing (status 6) durumunda kalmıyor** — The iOS worker reports `PREPARING` (6) while WebDriverAgent boots, and the iOS provider announced `ONLINE` (3) only after the first start. When the provider restarted a crashed worker (for example after the WDA MJPEG connection was lost), the device stayed at 6 until someone opened it. The UI still showed it as Available, but automation could not book it because booking requires status 3. The provider now announces `ONLINE` every time a worker becomes ready, including restarts. Update the iOS providers.

**iOS cihazlar worker yeniden başlatması sonrası artık Preparing (status 6) durumunda kalmıyor** — iOS worker'ı WebDriverAgent açılırken `PREPARING` (6) bildiriyor, iOS provider ise `ONLINE` (3) durumunu yalnızca ilk başlatmada gönderiyordu. Provider çöken bir worker'ı yeniden başlattığında (örneğin WDA MJPEG bağlantısı koptuğunda) cihaz, biri açana kadar 6'da kalıyordu. Arayüz cihazı Available gösterse de rezervasyon status 3 istediği için otomasyon cihazı alamıyordu. Provider artık worker her hazır olduğunda, yeniden başlatmalar dahil, `ONLINE` gönderiyor. iOS provider'larını güncelleyin.

**iOS worker no longer crash-loops or ends automation sessions while starting / iOS worker başlarken artık çökme döngüsüne girmiyor ve otomasyon oturumlarını sonlandırmıyor** — On startup the iOS worker created a new WebDriverAgent session, which replaced the session of an Appium run already using the device. It also died when reading the screen size took too long while the app under test was busy (`stale element reference`, `socket hang up`), which made the device restart over and over. The worker now reuses the active WDA session, gives startup requests a 30 s timeout, and keeps retrying the battery and screen-size lookup in the background instead of exiting. Swipes sent before the screen size is known are ignored instead of crashing the message loop.

**iOS worker başlarken artık çökme döngüsüne girmiyor ve otomasyon oturumlarını sonlandırmıyor** — iOS worker'ı açılırken yeni bir WebDriverAgent oturumu oluşturuyordu; bu, cihazı kullanan bir Appium koşumunun oturumunun yerini alıyordu. Test edilen uygulama meşgulken ekran boyutunu okumak uzun sürdüğünde (`stale element reference`, `socket hang up`) worker kapanıyor ve cihaz sürekli yeniden başlıyordu. Worker artık etkin WDA oturumunu yeniden kullanıyor, başlangıç isteklerine 30 sn zaman aşımı veriyor ve pil/ekran boyutu bilgisini kapanmak yerine arka planda yeniden deniyor. Ekran boyutu bilinmeden gelen kaydırma hareketleri mesaj döngüsünü çökertmek yerine yok sayılıyor.

**Taking a device that is still held by another user now fails cleanly / Başka bir kullanıcıda olan cihazı alma isteği artık düzgün şekilde reddediliyor** — When a device was still in another user's group, the device swallowed the conflict and confirmed the join, so the user's screen kept failing with "Device used by another user". The join is now rejected with a failure reply. Logs also no longer report an `UngroupMessage` for an already-free device as an error, and no longer warn when a WDA request outlives a session that was closed on purpose.

**Başka bir kullanıcıda olan cihazı alma isteği artık düzgün şekilde reddediliyor** — Cihaz hâlâ başka bir kullanıcının grubundayken çakışma yutuluyor ve katılım onaylanıyordu; kullanıcının ekranı "Device used by another user" hatasıyla düşmeye devam ediyordu. Katılım artık başarısız yanıtıyla reddediliyor. Ayrıca zaten boşta olan cihaza gelen `UngroupMessage` artık hata olarak loglanmıyor ve bilerek kapatılan bir oturumdan sonra yanıtlanan WDA istekleri için uyarı basılmıyor.

**A device never runs two workers at once / Bir cihaz için aynı anda iki worker çalışmıyor** — When a device worker was restarted, the previous worker could still be alive and both consumed the same device channel. A worker started while the device was being stopped or removed could also be left running. The provider now stops the previous worker before starting a new one and kills a newly spawned worker if the device was stopped, removed or restarted in the meantime.

**Bir cihaz için aynı anda iki worker çalışmıyor** — Bir cihazın worker'ı yeniden başlatıldığında önceki worker hâlâ çalışıyor olabiliyor ve ikisi aynı cihaz kanalını dinliyordu. Cihaz durdurulurken veya kaldırılırken başlatılan bir worker da açık kalabiliyordu. Provider artık yeni worker'ı başlatmadan önce öncekini durduruyor; bu arada cihaz durdurulmuş, kaldırılmış veya yeniden başlatılmışsa yeni açılan worker'ı sonlandırıyor.

## [0.10.7] — 2026-10-01

### Fixed / Düzeltildi

**Automation device release waits for cleanup acknowledgement / Otomasyon cihazının serbest bırakılması temizleme onayı bekler** — Automation runs now wait for each active device to acknowledge disconnect and leave automation mode before deleting the reservation or finishing the build. If cleanup fails or times out, the reservation and build remain available for retry, and a device already owned by a newer run is left untouched.

**Otomasyon cihazının serbest bırakılması temizleme onayı bekler** — Otomasyon çalıştırmaları, ayırmayı silmeden veya derlemeyi tamamlamadan önce etkin her cihazın bağlantıyı kesip otomasyon modundan çıktığını onaylamasını bekler. Temizleme başarısız olur veya zaman aşımına uğrarsa ayırma ve derleme yeniden deneme için korunur; daha yeni bir çalıştırmaya ait cihazlara dokunulmaz.

## [0.10.6] — 2026-10-01

### Added / Eklendi

**Admin-managed device runtime settings / Yönetici tarafından belirlenen cihaz çalışma zamanı ayarları** — Settings → General → Device Runtime Settings (Android profile, iOS profile and the new **iOS Screen Mode**) are now chosen by an admin and applied to every user. Non-admins see the current values read-only; changes from non-admins are rejected by the backend. The values are stored with the global alert message on the `MERCURY_ADMIN_EMAIL` user, pushed immediately to every device currently in use, sent to each device when a user takes it, and are not touched by *Reset settings*. The iOS Screen Mode selector explains each choice in plain language: *Server default* (keeps the provider's `IOS_SCREEN_CAPTURE_MODE`), *Standard* (WDA screenshots, ~10-15 fps, most stable) and *Smooth* (experimental USB video, ~30 fps, USB-connected devices only); it applies the next time a device screen is opened.

**Yönetici tarafından belirlenen cihaz çalışma zamanı ayarları** — Ayarlar → Genel → Cihaz Çalışma Zamanı Ayarları (Android profili, iOS profili ve yeni **iOS Ekran Modu**) artık yönetici tarafından seçilir ve tüm kullanıcılara uygulanır. Yönetici olmayan kullanıcılar mevcut değerleri salt okunur görür; bu kullanıcılardan gelen değişiklikler backend tarafından reddedilir. Değerler global uyarı mesajıyla birlikte `MERCURY_ADMIN_EMAIL` kullanıcısında saklanır, o anda kullanımda olan tüm cihazlara hemen iletilir, bir kullanıcı cihaz aldığında cihaza gönderilir ve *Ayarları sıfırla* ile değişmez. iOS Ekran Modu seçicisi her seçeneği sade bir dille açıklar: *Sunucu varsayılanı* (provider'ın `IOS_SCREEN_CAPTURE_MODE` değerini korur), *Standart* (WDA ekran görüntüleri, ~10-15 fps, en kararlı) ve *Akıcı* (deneysel USB video, ~30 fps, yalnızca USB ile bağlı cihazlar); cihaz ekranı bir sonraki açılışta uygulanır.

**USB screen mirroring for iOS / iOS için USB ekran yansıtma** — iOS screens are now captured through the same CoreMediaIO/AVFoundation mirroring path QuickTime Player uses and encoded with VideoToolbox, instead of re-encoding WebDriverAgent XCTest screenshots. This lifts the ~10-15 fps screenshot ceiling to ~30 fps with much lower latency and stops screen capture from competing with WDA for touch actions. The WDA MJPEG path remains as an automatic fallback for Wi-Fi-only devices or providers without camera permission. Configure with `IOS_SCREEN_CAPTURE_MODE` (`auto`/`avcapture`/`mjpeg`) and `IOS_SCREEN_MIRROR_FRAME_RATE`.

**iOS için USB ekran yansıtma** — iOS ekranı artık WebDriverAgent XCTest ekran görüntülerini yeniden kodlamak yerine QuickTime Player'ın kullandığı CoreMediaIO/AVFoundation yansıtma yolu üzerinden yakalanıp VideoToolbox ile kodlanır. Bu, ~10-15 fps ekran görüntüsü tavanını çok daha düşük gecikmeyle ~30 fps'e çıkarır ve ekran yakalamanın dokunma eylemleri için WDA ile yarışmasını önler. Yalnızca Wi-Fi'daki cihazlar veya kamera izni olmayan provider'lar için WDA MJPEG yolu otomatik yedek olarak korunur. `IOS_SCREEN_CAPTURE_MODE` (`auto`/`avcapture`/`mjpeg`) ve `IOS_SCREEN_MIRROR_FRAME_RATE` ile yapılandırılır.

### Changed / Değiştirildi

**Admin-only device recovery actions / Yalnızca yöneticiye özel cihaz kurtarma eylemleri** — The Restart and Repair Touch buttons on the device control panel are now only shown to admin accounts. Both reboot the device or rewrite its stored display geometry, which disrupts other users' sessions.

**Yalnızca yöneticiye özel cihaz kurtarma eylemleri** — Cihaz kontrol panelindeki Yeniden Başlat ve Dokunmayı Onar düğmeleri artık yalnızca yönetici hesaplarına gösterilir. Her ikisi de cihazı yeniden başlattığı veya kayıtlı ekran geometrisini yeniden yazdığı için diğer kullanıcıların oturumlarını kesintiye uğratır.

**WebDriverAgent 16.13.6** — Updated the bundled iOS control service to stable WebDriverAgent 16.13.6. Includes upstream fixes for screenshot orientation/scaling, coordinate-drag hangs, stale-session handling, HTTP connection cleanup, and idle-wait recovery, plus faster accessibility lookups/XML generation and a new `currentDisplayId` screenshot setting.

**WebDriverAgent 16.13.6** — Paketlenen iOS kontrol servisi kararlı WebDriverAgent 16.13.6 sürümüne güncellendi. Ekran görüntüsü yönü/ölçeklendirmesi, koordinatla sürükleme sırasında takılma, eski oturumların işlenmesi, HTTP bağlantılarının temizlenmesi ve uygulamanın kararlı hale gelmesini bekleme ayarlarının geri yüklenmesi için düzeltmeler; daha hızlı erişilebilirlik aramaları/XML üretimi ve yeni `currentDisplayId` ekran görüntüsü ayarı içerir.

### Fixed / Düzeltildi

**Automation runs no longer show Finished at their timeout while still running / Otomasyon koşumları çalışırken timeout anında artık Finished görünmüyor** — The Builds page and the group scheduler decided whether a run was still active only from the device owner stored in the database. If that owner was cleared mid-run (for example a heartbeat or USB flap briefly marking the device absent), the run flipped to `Finished` at its planned stop (e.g. minute 10 for `timeout=600`) and its group was deleted, even though the test kept running on the device. Devices in an automation group now send an `AutomationAliveMessage` every 30 s; a run stays `Running` while any of its devices is owned by it **or** reported alive within the last 90 s, and closes at the last sign of life once they stop. Runs whose devices were never taken still close at the timeout. Update the providers (Android provider and iOS provider) together with the server; providers that do not send the signal keep the previous behaviour.

**Otomasyon koşumları çalışırken timeout anında artık Finished görünmüyor** — Builds sayfası ve grup zamanlayıcısı koşumun hâlâ aktif olup olmadığına yalnızca veritabanındaki cihaz sahibi (owner) bilgisine bakıyordu. Bu bilgi koşum sırasında silinirse (örneğin kısa bir heartbeat veya USB kopması cihazı bir anlığına absent işaretlerse) test cihazda sürmesine rağmen koşum planlanan bitişte (`timeout=600` için 10. dakika) `Tamamlandı` oluyor ve grubu siliniyordu. Artık otomasyon grubundaki cihazlar her 30 sn'de bir `AutomationAliveMessage` gönderiyor; koşum, cihazlarından biri ona ait olduğu **veya** son 90 sn içinde sinyal gönderdiği sürece `Çalışıyor` kalıyor, sinyaller kesilince son canlılık anında kapanıyor. Hiç cihaz alınmamış koşumlar yine timeout'ta kapanır. Provider'ları (Android provider ve iOS provider) sunucuyla birlikte güncelleyin; sinyal göndermeyen eski provider'larda önceki davranış sürer.

**WDA signing no longer breaks on upgrade / WDA imzalaması güncellemede artık bozulmuyor** — Upgrading the bundled WebDriverAgent replaces the Xcode project, which silently discarded a `DEVELOPMENT_TEAM` configured inside `WebDriverAgent.xcodeproj`. Every iOS worker then failed its `xcodebuild` step and exited, taking the provider down with `502` errors and an unhelpful "iOS control service is recovering" message. The runtime deploy now preserves the host-local `.ios-provider.env`, the build failure reports the missing development team and how to set it, and the README documents `.ios-provider.env` as the upgrade-safe way to configure signing.

**WDA imzalaması güncellemede artık bozulmuyor** — Paketlenen WebDriverAgent'ın güncellenmesi Xcode projesini değiştirdiği için `WebDriverAgent.xcodeproj` içine yazılmış `DEVELOPMENT_TEAM` ayarı sessizce siliniyordu. Bu durumda tüm iOS worker'ları `xcodebuild` adımında başarısız olup sonlanıyor, provider `502` hatalarıyla ve yardımcı olmayan "iOS control service is recovering" mesajıyla çöküyordu. Artık runtime deploy'u makineye özel `.ios-provider.env` dosyasını koruyor, derleme hatası eksik geliştirici takımını ve nasıl ayarlanacağını bildiriyor ve README `.ios-provider.env` dosyasını güncellemeden etkilenmeyen imzalama yöntemi olarak belgeliyor.

**iOS devices no longer disconnect when a viewer opens them / iOS cihazlar izleyici açınca artık kopmuyor** — USB screen mirroring was the default capture path, but starting it makes the iPhone/iPad re-enumerate on USB. That drops the usbmux tunnels to WebDriverAgent, the WDA MJPEG health socket closes, and the device worker exits about half a second after the viewer connects — so every iOS device showed a `502` and never opened. `IOS_SCREEN_CAPTURE_MODE` now defaults to `mjpeg` (the v0.8.0 behaviour); USB mirroring stays available as an experimental opt-in via `IOS_SCREEN_CAPTURE_MODE=auto`.

**iOS cihazlar izleyici açınca artık kopmuyor** — USB ekran yansıtma varsayılan yakalama yoluydu, ancak başlatıldığında iPhone/iPad USB'de yeniden tanıtılıyor. Bu, WebDriverAgent'a giden usbmux tünellerini koparıyor, WDA MJPEG sağlık soketi kapanıyor ve cihaz worker'ı izleyici bağlandıktan yaklaşık yarım saniye sonra sonlanıyordu; bu yüzden tüm iOS cihazlar `502` verip hiç açılmıyordu. `IOS_SCREEN_CAPTURE_MODE` artık varsayılan olarak `mjpeg` (v0.8.0 davranışı); USB yansıtma `IOS_SCREEN_CAPTURE_MODE=auto` ile deneysel olarak açılabilir.

**A single WDA MJPEG drop no longer kicks users off an iOS device / Tek bir WDA MJPEG kopması kullanıcıyı artık iOS cihazdan atmıyor** — The MJPEG liveness socket was meant to retry four times, but it marked the device absent (which exits the worker) on the very first close, so any brief usbmux blip ended the active session and made the device unavailable for ~15 s. The socket also had no `error` listener, so a refused reconnect would have crashed the worker. Drops are now retried, the retry budget resets after 30 s of stable connection, and the device is reported lost only when WDA cannot be reached again.

**Tek bir WDA MJPEG kopması kullanıcıyı artık iOS cihazdan atmıyor** — MJPEG canlılık soketi dört kez yeniden denemek üzere tasarlanmıştı, ancak daha ilk kopmada cihazı yok olarak işaretliyordu (bu worker'ı sonlandırır). Bu yüzden kısa bir usbmux aksaması bile aktif oturumu bitiriyor ve cihazı ~15 sn kullanılamaz hale getiriyordu. Sokette `error` dinleyicisi de yoktu; reddedilen bir yeniden bağlanma worker'ı çökertirdi. Artık kopmalar yeniden deneniyor, 30 sn kararlı bağlantıdan sonra deneme hakkı sıfırlanıyor ve cihaz yalnızca WDA'ya tekrar ulaşılamadığında kayıp olarak bildiriliyor.

**A failed usbmux tunnel no longer takes down every iOS device / Başarısız bir usbmux tüneli artık tüm iOS cihazları düşürmüyor** — Once a port relay was ready, `openPort()` removed its only `error` listener, but the relay keeps emitting `error` for each connection it cannot tunnel — for example while WDA is restarting, or while a device briefly disappears during USB re-enumeration. The unhandled `UsbmuxdError: Tunnel failed, Err #3: Port isn't available or open` then crashed the whole iOS provider and disconnected every attached device at once. Those per-connection failures are now logged and the provider keeps running.

**Başarısız bir usbmux tüneli artık tüm iOS cihazları düşürmüyor** — Port relay'i hazır olduktan sonra `openPort()` tek `error` dinleyicisini kaldırıyordu; oysa relay tünel açamadığı her bağlantı için `error` yaymaya devam ediyor (örneğin WDA yeniden başlarken veya cihaz USB'de yeniden tanıtılırken bir anlığına kaybolduğunda). İşlenmeyen `UsbmuxdError: Tunnel failed, Err #3: Port isn't available or open` hatası tüm iOS provider'ı çökertiyor ve bağlı bütün cihazları aynı anda koparıyordu. Bu bağlantı hataları artık loglanıyor ve provider çalışmaya devam ediyor.

## [0.8.0] — 2026-08-30

### Added / Eklendi

**Device display names / Cihaz görünen adları** — Device card titles can now be assigned a persistent custom name from the UI and reset to the automatically detected model name. The alias is also used in device tables, settings, shell selection, and the active device header.

**Cihaz görünen adları** — Cihaz kartı başlıklarına artık UI üzerinden kalıcı özel ad verilebilir ve ad otomatik algılanan model adına sıfırlanabilir. Alias; cihaz tablolarında, ayarlarda, shell seçiminde ve aktif cihaz başlığında da kullanılır.

**Android media upload / Android medya yükleme** — The device Upload panel can now send supported photos and videos to `Pictures/Mercury` or `Movies/Mercury` and refresh the Android gallery. The media option is not shown for iOS devices.

**Android medya yükleme** — Cihazdaki Yükle paneli artık desteklenen fotoğraf ve videoları `Pictures/Mercury` veya `Movies/Mercury` klasörüne gönderebilir ve Android galerisini yeniler. Medya seçeneği iOS cihazlarda gösterilmez.

**Cross-platform clipboard / Platformlar arası pano** — The Clipboard panel can now send multiline Unicode text to both Android and iOS device clipboards, read the current value, and report transfer errors. iOS writes use WebDriverAgent `setPasteboard`.

**Platformlar arası pano** — Pano paneli artık çok satırlı Unicode metni Android ve iOS cihaz panosuna gönderebilir, mevcut değeri okuyabilir ve aktarım hatalarını gösterebilir. iOS yazma işlemi WebDriverAgent `setPasteboard` kullanır.

### Changed / Değiştirildi

**Low-latency iOS screen streaming / Düşük gecikmeli iOS ekran akışı** — iOS now opens directly over authenticated H.264 WebSocket when WebCodecs is available, retains WebRTC as a compatibility path, bounds VideoToolbox and browser render queues, reuses pixel buffers, and drops stale frames under backpressure instead of accumulating control latency.

**Düşük gecikmeli iOS ekran akışı** — iOS, WebCodecs kullanılabildiğinde doğrudan kimlik doğrulamalı H.264 WebSocket ile açılır; WebRTC uyumluluk yolu olarak korunur. VideoToolbox ve tarayıcı render kuyrukları sınırlandırılır, pixel buffer'lar yeniden kullanılır ve ağ baskısında kontrol gecikmesi biriktirmek yerine eski kareler atılır.

**WebDriverAgent 16.11.4** — Updated the bundled iOS control service to WebDriverAgent 16.11.4.

**WebDriverAgent 16.11.4** — Paketlenen iOS kontrol servisi WebDriverAgent 16.11.4 sürümüne güncellendi.

### Fixed / Düzeltildi

**Current iPhone model names / Güncel iPhone model adları** — Added mappings for the iPhone 17 family (`iPhone18,1`–`iPhone18,5`), corrected duplicate iPhone 16 Plus identifiers, and made unknown future identifiers fall back to the device-reported name instead of exposing the raw product code.

**Güncel iPhone model adları** — iPhone 17 ailesi (`iPhone18,1`–`iPhone18,5`) eşlemeleri eklendi, yinelenen iPhone 16 Plus kimlikleri düzeltildi ve gelecekteki bilinmeyen kimliklerin ham ürün kodu yerine cihazın bildirdiği ada düşmesi sağlandı.

**Automatic network configuration / Otomatik ağ yapılandırması** — Fresh installations default to automatic LAN address detection instead of shipping a machine-specific address. Manual domains remain supported with `MERCURY_DOMAIN_MODE=manual`.

**Otomatik ağ yapılandırması** — Yeni kurulumlar makineye özel sabit adres yerine otomatik LAN adresi algılamayı kullanır. Manuel domain kullanımı `MERCURY_DOMAIN_MODE=manual` ile desteklenmeye devam eder.

---

## [0.7.0] — 2026-08-27

### Added / Eklendi

**H.264 screen transport / H.264 ekran taşıması** — Added authenticated H.264 screen streaming for Android and iOS, including WebCodecs codec bootstrap, cached GOP recovery, and a VideoToolbox-based iOS encoder.

**H.264 ekran taşıması** — Android ve iOS için kimlik doğrulamalı H.264 ekran akışı, WebCodecs codec başlangıcı, GOP kurtarma ve VideoToolbox tabanlı iOS encoder eklendi.

### Fixed / Düzeltildi

**iOS interaction latency / iOS etkileşim gecikmesi** — Preserved live capture during pointer gestures, shortened swipe replay, routed large axis-aligned scrolls through WDA's faster directional endpoint, and initialized WDA before H.264 authentication so the first input is not dropped.

**iOS etkileşim gecikmesi** — Pointer hareketlerinde canlı görüntü korunuyor, swipe yeniden oynatma süresi kısaltılıyor, büyük eksenli scroll'lar hızlı WDA endpoint'ine yönlendiriliyor ve ilk input'un kaybolmaması için H.264 kimlik doğrulamasından önce WDA başlatılıyor.

## [0.4.4] — 2026-07-28

### Fixed / Düzeltildi

**Device type filter (cihaz type filtresi)** — `/api/v1/autotests?type=android|ios` was matching a non-existent `type` field, always returning zero devices. Now translates to correct platform fields: `manufacturer` ≠ Apple + `platform` empty/Android (for Android), or `platform` iOS/tvOS / `manufacturer` Apple / `ios: true` (for iOS).

**Cihaz type filtresi** — `/api/v1/autotests?type=android|ios` var olmayan `type` alanıyla eşleşiyordu, hep 0 cihaz döndürüyordu. Şimdi doğru platform alanlarına çevriliyor: `manufacturer` ≠ Apple + `platform` boş/Android (Android için), veya `platform` iOS/tvOS / `manufacturer` Apple / `ios: true` (iOS için).

### Added / Eklendi

**Serials parameter (serial parametresi)** — Reserve specific devices by serial list:
```bash
GET /api/v1/autotests?timeout=600&run=my-run&serials=SERIAL_A,SERIAL_B
# Returns: group_id + devices → release with DELETE /api/v1/autotests?group=GROUP_ID
```
- `amount` is now optional when `serials` is provided
- Works for both single-run and `addDevices` endpoints
- All existing checks (bookable, free, lock) still apply

**Serial parametresi** — Belirli cihazları serial listesiyle ayır:
```bash
GET /api/v1/autotests?timeout=600&run=my-run&serials=SERIAL_A,SERIAL_B
# Yanıt: group_id + devices → release DELETE /api/v1/autotests?group=GROUP_ID ile
```
- `amount` serials verildiğinde opsiyonel
- Hem tekli hem `addDevices` endpointleri destekliyor
- Tüm mevcut kontroller (bookable, free, lock) uygulanıyor

**Automation examples in three frameworks (üç framework'te otomasyon örnekleri)**

- **Ruby** [`examples/automation-ruby/`](examples/automation-ruby/README.md): stdlib only, no gems
  - `mercury_client.rb` — shared client (`reserve` / `use_device` / `release`)
  - `single_run.rb` — **single run**: reserve 1 device, connect, release
  - `parallel_run.rb` — **parallel run**: reserve N devices, drive each in its own thread, release once
  - `appium_session.rb` — helper for test scenarios (reserve + Appium + always release)
  - `settings_test_pass.rb` / `settings_test_fail.rb` — passing & failing Appium scenarios
  - All files: EN+TR comments, no hardcoded tokens/IPs, env-based config

- **Java** [`examples/automation-java/`](examples/automation-java/README.md): Maven 17+, Appium `java-client` + `gson`
  - `MercuryClient.java` — shared client
  - `SingleRun.java` / `ParallelRun.java` — single & parallel modes
  - `AppiumSession.java` — helper for test scenarios
  - `SettingsTestPass.java` / `SettingsTestFail.java` — Appium scenarios (Android/iOS)
  - All files: EN+TR comments, thread pool for parallelism, always release in finally block

- **Playwright** [`examples/automation-playwright/`](examples/automation-playwright/README.md): Node 18+, zero-dependency REST client
  - `mercury-client.mjs` — shared client (global `fetch`)
  - `single-run.mjs` / `parallel-run.mjs` — single & parallel with `Promise.all`
  - `android-session.mjs` — helper for test scenarios
  - `web-test-pass.mjs` / `web-test-fail.mjs` — web testing scenarios on Android only
  - **Note**: Playwright drives only Android devices (via adb); use Appium examples (Ruby/Java) for iOS

**Otomasyon örnekleri üç framework'te** [`examples/`](examples/)

- **Ruby** [`examples/automation-ruby/`](examples/automation-ruby/README.md): stdlib sadece, gem yok
  - Ayırma + tekli + çoklu + Appium senaryoları (Settings uygulaması)
  - Başarılı & başarısız testler; cihaz her zaman bırakılır

- **Java** [`examples/automation-java/`](examples/automation-java/README.md): Maven 17+
  - Ayırma + tekli + çoklu (thread pool) + Appium senaryoları
  - EN+TR yorumlar, finally'de hep bırakma

- **Playwright** [`examples/automation-playwright/`](examples/automation-playwright/README.md): Node 18+
  - Android cihazlar üzerinde Chrome web testi (adb via _android API)
  - Tekli + çoklu (`Promise.all`)
  - İOS için Appium örneklerine referans

### Changed / Değiştirildi

**Documentation** — automation-api.md, parallel-execution.md
- Add detailed workflow diagrams: high-level architecture, step-by-step single run, parallel model comparison, Appium role vs Mercury responsibility, topology A/B explanation
- Add Java & Playwright example sections (clickable links, EN+TR)
- All .rb/.mjs files syntax-checked; Java compiles with Maven
- No breaking changes to the API; `type` filter now works as intended

**Dokümentasyon** — automation-api.md, parallel-execution.md
- Detaylı workflow diyagramları: mimari, adım adım tekli akış, paralel model karşılaştırması, Appium vs Mercury rolleri, topoloji A/B açıklaması
- Java & Playwright örnek bölümleri eklendi (tıklanabilir linkler, EN+TR)
- Tüm .rb/.mjs dosyaları syntax-check'li; Java Maven'le derlenebilir
- API'de kırılma yok; `type` filtresi artık doğru çalışıyor

---

## [0.4.3] — YYYY-MM-DD

(Earlier releases go here / Önceki sürümler buraya gelir)
