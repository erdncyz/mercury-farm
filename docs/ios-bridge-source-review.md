# Mercury Farm için iOS köprüsü seçimi

18 Aralık 2026 · Mercury `c2bddb9` · macOS 27.3, arm64, Xcode 27.3 (27C47)

## Karar

Ayrı bir genel amaçlı Swift SDK başlatmayı önermiyorum. Gerçek cihaz videosu Mercury’de var. Canlı dokunma için önce Device Hub Pro’nun bağımsız çalışan fastinput bileşenini denemek, simülatör için Meta idb’nin hazır H.264 ve giriş servislerini değerlendirmek en az yeni altyapı gerektiren yol. Device Hub Pro’nun simülatör köprüsü de çalışabilir bir seçenek. Bu öneri [ilk araştırmadaki](ios-native-manual-control.md) fiziksel cihaz için Python prototipi önerisini güncelliyor.

Hedef, tarayıcıda izleme ve kontrol sırasında WDA çalıştırmamak. Ayrıca telefonu imzalı bir XCTest yardımcısına bağımlı kılmadan temel girişleri sunmayı tercih ettim. Bu ikinci kriter alternatifleri değerlendirirken yaptığım bir tasarım seçimi. WDA otomasyonda korunuyor.

| İncelenen kod | Mercury’nin doğrudan alabileceği çıktı | En önemli sınır |
|---|---|---|
| [Device Hub Pro f7fa980](https://github.com/gitemre/device-hub-pro/tree/f7fa98000010508542c916ca75b735cf0561eccd) | Kalıcı yardımcı süreçle fiziksel HID, Swift kütüphanesinde iki hedef için piksel tamponları | Hazır uygulamadaki bazı girişler XCTest'e geçiyor. Simülatör sürüm kontrolü var. |
| [ipb 0.6.0, 8c227a1](https://github.com/ipbtools/ipb/tree/8c227a10710dad479852aa0203de729fed57471b) | Fiziksel cihaz komutları, JPEG akışı, etkileşimli Mac penceresi | Simülatör yok. Pencere içindeki sürekli hareket yolunu bağımsız bir tarayıcı API’si olarak sunmuyor. |
| [Meta idb 319ff64](https://github.com/meta/idb/tree/319ff6456b0133e64c2f331c188c8370174d34d1) | Simülatör için gRPC üzerinden H.264 ve canlı HID, fiziksel cihaz için Swift liveTouch | Fiziksel cihaz gRPC işleyicisi hareket tamamlanana kadar bekliyor. |

## 1. Device Hub Pro

### Fiziksel cihaz

[fastinput/PROVENANCE.md](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/fastinput/PROVENANCE.md) ipb’nin `f2e85a6` sürümünden alınan Swift ve assembly dosyalarını tek tek belirtiyor. [Native görüntü modülü](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProNativeMirror/AQNativeMirrorSession.m#L1-L13) de ipb’nin ayna kodundan türetilmiş. Dolayısıyla bu iki proje birbirinden bağımsız iki ayrı teknik doğrulama sayılmamalı.

- [fastinput_main.m](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/fastinput/Sources/fastinput_main.m#L217-L251) CoreDevice UUID bekliyor. Mercury’nin donanım UDID’sini doğrudan vermek hatalı olur. Eşleşmeyi tekil doğrulayıp cihaz adıyla seçim yapmamak gerekiyor.
- Yardımcı süreç bağlantıyı açık tutuyor, dokunmatik yüzeyi buluyor ve standart giriş/çıkış üzerinden satır başına bir komut ve tek yanıt veriyor. [Protokol](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/fastinput/Sources/fastinput_main.m#L1-L27) portre paneline göre 0–1 koordinatlarıyla down, move, up, alt kenar hareketleri, tuşlar ve ping sunuyor. Bu, Node worker’ın doğrudan yönetebileceği bir süreç. Metin komutu yazdırılabilir US ASCII ile sınırlı. Eşzamanlı çoklu parmak kimliği yok. Komutları doğrulanmış alanlardan üretmek, satır sonlarını reddetmek ve fiziksel klavye düzenini sınamak gerekiyor.
- [FastInputSession.live](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProKit/Apple/FastInput/FastInputSession.swift#L514-L551) yardımcı programı ayrıca derliyor ve Apple’ın cihaz tünelini açık tutuyor. Sadece Swift paketini eklemek bu kaynakların dağıtımını çözmüyor. Sadece ikiliyi çağırmak da aynı tünel ömrünü sağlamıyor. Mercury’nin RemoteXPC görüntü oturumu sırasında bu kontrol yolunun kesintisiz çalıştığı gerçek telefonda doğrulanmalı.
- [Fiziksel giriş yönlendiricisi](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProKit/Apple/Control/PhysicalControlInputRouter.swift#L28-L46) bazı işlemler ve hatalarda imzalı XCTest çalıştırıcısına geçebiliyor. Bu WDA’dan ayrı bir süreç. [Hazır CLI/MCP](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/docs/ai-agents.md#L174-L186) gerçek telefon için görünür pencere bekliyor. Mercury’de ayrı bir yetkili manuel oturum üzerinden yalnız fastinput kullanmak daha uygun.

### Simülatör

[SimulatorMirrorSession](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProKit/Apple/Live/SimulatorMirrorSession.swift#L548-L564) kareleri CVPixelBuffer olarak FrameStore’a koyuyor. [send(contacts:)](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProKit/Apple/Live/SimulatorMirrorSession.swift#L621-L629) yayınlanan kareye göre koordinat dönüşümü yapıyor. İlk kareden önce temas gönderilmemeli. [ObjC köprüsü](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProSimBridge/PROVENANCE.md) idb’den yararlanıyor. Duo iç paneli gibi birden fazla ekranı hedeflemek için ayrıca ekran seçebiliyor.

[Swift paketindeki](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Package.swift#L38-L67) Kit hedefi Android kaynaklarını ve gRPC bağımlılıklarını da getiriyor. Bu yolu seçersek görüntüyü H.264’e kodlayıp Mercury’ye aktaracak küçük bir Swift programı gerekir. Doğrudan piksel tamponlarını Node’a taşımak yüksek kopyalama maliyeti yaratır.

## 2. ipb

[Makefile](https://github.com/ipbtools/ipb/blob/8c227a10710dad479852aa0203de729fed57471b/Makefile#L13-L34) Objective-C, Swift ve assembly derliyor. Önceki yalnız Swift tanımlamam eksikti. [CLI](https://github.com/ipbtools/ipb/blob/8c227a10710dad479852aa0203de729fed57471b/bin/ipb#L402-L418) normal HID işlemlerinde yardımcı süreç çağırıyor. [mirror.m](https://github.com/ipbtools/ipb/blob/8c227a10710dad479852aa0203de729fed57471b/Sources/mirror.m#L1838-L1861) sürekli sürüklemeyi AppKit fare olaylarından işliyor. [video_stream.m](https://github.com/ipbtools/ipb/blob/8c227a10710dad479852aa0203de729fed57471b/Sources/video_stream.m#L222-L227) stdout’a dört bayt uzunluk ve JPEG yazıyor. Bu yolu WebRTC için yeniden kodlamak Mercury’nin mevcut HEVC → H.264 yoluna ek bir seçenek olur, temel bir eksikliği çözmez. ipb’yi fiziksel cihazda karşılaştırma ve tanılama için tutmak yeterli.

## 3. Meta idb

- [Companion sözleşmesi](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/proto/idb.proto#L1269-L1302) video için FPS, ölçek, bit hızı ve anahtar kare aralığını kabul ediyor. [Çeviri katmanı](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/CompanionLib/SwiftServer/Translation/VideoStreamRequestTranslation.swift#L35-L48) H.264 Annex B seçiyor. [Kare yazıcısı](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBVideoCore/Writers/AnnexBFrameWriter.swift#L34-L47) anahtar karede parametre kümelerini de yazıyor. Mercury [paket ayırıcısını](../lib/units/ios-device/plugins/screen/h264-capture.js#L12) kullanabilir. Ayrıca anahtar kare işareti ve monoton zaman damgası üretmeli.
- [HidMethodHandler](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/CompanionLib/SwiftServer/MethodHandlers/HidMethodHandler.swift#L32-L62) hedefe göre iki ayrı yol izliyor. Simülatörde akışı parça parça işliyor. [DTUHID](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBSimulatorControl/HID/SimulatorDigitizerHIDTransport.swift#L13-L39) ilk DOWN’ı başlangıç, sonraki DOWN’ları hareket, UP’ı bitiş olarak yorumluyor. Fiziksel cihazda [DeviceHIDRequest.read](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/CompanionLib/SwiftServer/MethodHandlers/DeviceHIDRequest.swift#L18-L42) önce tüm diziyi topluyor. Slider’ı basılı tutarken hareketi anlık yansıtmak için fiziksel gRPC yolu uygun değil.
- Gerçek cihaz için [Swift liveTouch](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBDeviceHID/DeviceHIDCommands.swift#L113-L164) tek temas boyunca olayları anında alıyor. [Sürüm koşulu](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBDeviceHID/DeviceHIDRuntime.swift#L190-L210) arm64, macOS 26.6 ve CoreDevice/CoreDeviceUtilities 651.13.5 veya üzeri. Yerel iki framework’ün kaynak sürümü 699.4. Bu ön koşulların sağlanması telefonda olay teslimini kanıtlamıyor. [Kök Package.swift](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/Package.swift#L11-L28) yalnız idb-repl sunuyor. Swift yolunun ek derleme ve süreç entegrasyonu var.
- [Fiziksel video](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBDeviceControl/Video/DeviceVideoStream.swift#L39-L53) AVFoundation tabanlı. Mercury’nin mevcut CoreDevice yayınını değiştirmek için gerekçe görmedim.

## 4. Yerel test yöntemi

Üç projeyi geçici dizinlere ayrı ayrı klonladım. Üçünün de incelenen kök LICENSE dosyası MIT. Dağıtım sırasında dahil edilen her bileşenin telif ve lisans bildirimleri, özellikle Device Hub Pro içindeki ipb bildirimi ayrıca korunmalı. Apple özel servislerinin gelecek sürümlerde aynı davranacağı varsayılmamalı.

- **ipb** için `make -j 3 all build/test-input-reports` ve `./build/test-input-reports` geçti. Bu testler digitizer rapor boyutu, kenar hareketi ve klavye bitlerini kontrol ediyor. Gerçek telefon teslimatı ölçülmedi.
- **Device Hub Pro** için `swift build --target DeviceHubProKit` ve `bash fastinput/build.sh <geçici-çıktı>` geçti. Yardımcı program cihaz kimliği yokken beklenen 2 koduyla çıktı. [Sürüm kontrolü](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProKit/Apple/Live/BridgeCompatibility.swift#L60-L78) yalnız 1171 ve 1174 serilerini doğrulanmış sayıyor. Burada yüklü CoreSimulator 1215.3 için sadece test sürecinde DHP_SIMBRIDGE_ALLOW_UNTESTED=1 kullandım. [Projenin kendi testi](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Scripts/ios-bridge-smoke.sh) ayrı cihaz setinde geçici simülatör açıyor. İmzalama seçeneği ad hoc, sürükleme süresi 4 saniye.
- **Meta idb** için `./build.sh build idb_companion` geçti. Derleme sırasında Device Hub Pro derlemesinin ürettiği protoc 35.1’i geçici PATH üzerinden kullandım. Aynı idb sürümünün proto dosyasından geçici Python gRPC istemcisi oluşturdum. Python yalnız bu testte kullanıldı. [Companion’ı](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/Companion/main.swift#L83-L92) özel cihaz setinde tek simülatör ve Unix soketiyle çalıştırdım. Varsayılan TCP dinleyicisini farm ağına açmaya gerek yok. Video isteğinde H264 ve 30 FPS istedim. Eşzamanlı HID akışında Ayarlar listesine x=185, y=660’tan y=260’a doğru 40 ms aralıklarla 21 DOWN, ardından UP gönderdim. Hareket öncesinde, UP isteğinden önce ve sonrasında ayrı ekran görüntüleri aldım. Akışı ffprobe ile kontrol ettim. Mesaj sayısı ve istenen FPS gecikme ölçümü sayılmaz.
- Mercury tarayıcısı, WebRTC bağlantısı, iki yönlü ekran döndürme, çoklu cihaz yükü ve Appium ile eşzamanlı izleme bu deneylerin dışında kaldı. Herhangi bir fiziksel iPhone bağlı görünmediği için telefonda HID testi yapmadım.

## 5. Deney sonuçları

| Hedef | Device Hub Pro | idb_companion |
|---|---|---|
| iPhone 18 Pro, iOS 27.2 | Orijinal test geçti. İlk BGRA kare 690 ms, sürükleme, dokunma ve Home başarılı. | 1206 × 2622 H.264 çözüldü. İlk denemede hareketi yalnız bırakma sonrasında gözledim. İkinci denemede UP öncesinde kaydı. |
| iPhone 16 Pro, iOS 18.6 | İlk BGRA kare 381 ms. İki denemede sabit dokunma kontrolü başarısız. Hedef düzeltilince tüm kontroller geçti. | 1206 × 2622 H.264 çözüldü. UP öncesinde ve sonrasında ekran değişimi gözlendi. |

Device Hub Pro’nun [dokunma testi](https://github.com/gitemre/device-hub-pro/blob/f7fa98000010508542c916ca75b735cf0561eccd/Sources/DeviceHubProSimBridgeSmoke/main.swift#L619-L650) telefonlarda ekranın genişliğinin %50’sine, yüksekliğinin %62’sine dokunuyor. iOS 18.6 ekranında bu nokta satırlar arasındaki boşluğa denk geldi. Geçici test kopyasında yalnızca y değerini 0,395 yaptım. [Genel ekranı açıldı](ios-bridge-evidence/dhp-18.png), ilk değişim 208,7 ms sonra gözlendi. Bu süreler yerel test aracına ait. WebRTC performansı olarak kullanılmamalı.

idb görüntülerinde soldan sağa hareket öncesi, parmak hâlâ basılıyken ve bırakma sonrası görülüyor. iOS 27.2 tekrarında önce bir temas gönderip bekledim ve UP öncesi beklemeyi 1,5 saniyeye uzattım. İki değişken birlikte değiştiğinden ilk gecikmenin nedenini ayıramıyorum. iOS 18.6 testinde de UP öncesi 1,5 saniye bekledim.

![iOS 27.2 üzerinde idb ile kaydırma](ios-bridge-evidence/idb-27.png)

![iOS 18.6 üzerinde idb ile kaydırma](ios-bridge-evidence/idb-18.png)

## 6. Mercury’ye kalan iş

1. **Simülatör** için tek bir idb_companion sürecini ilgili UDID ve yerel Unix soketiyle yönet. Güncel kaynak sürümünü sabitle. Node tarafında gRPC istemcisi ve paket dönüştürme gerekiyor. İlk kare, ilk hareket, yeniden bağlanma ve yön değişimini Mercury’de ölç.
2. **Fiziksel cihaz** için [mevcut görüntü yolunu](../lib/units/ios-device/plugins/screen/native-h264-capture.js) koru. Bir test telefonunda önce tek görüntüyle fastinput, ardından tünel yenileme, Türkçe klavye ve yön değişimini dene. Başarısızsa idb Swift liveTouch değerlendirilebilir.
3. **Manuel oturum** için [web girişini](../ui/src/services/touch-service/touch-service.ts#L469) anlık temaslara geçir. [İzle ve Kullan](../ui/src/store/device-connection.ts#L47), [worker başlangıcı](../lib/units/ios-device/index.js#L152), cihaz bilgisi, ekran yönü ve [MJPEG yedeğinden](../lib/units/ios-device/plugins/screen/screen-capture.js#L14) WDA çağrılarını ayır. Yalnızca yetkili otomasyon talebinde WDA başlat. Manuel kontrol kaybolduğunda teması sonlandır, otomasyon çalışırken sadece izleme aç.
