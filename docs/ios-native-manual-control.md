# Mercury Farm’da WDA’sız iOS görüntüleme ve manuel kontrol

18 Aralık 2026 · İncelenen Mercury sürümü `c2bddb9` · Tasarım önerisi

## Karar

Manuel kullanımda WebDriverAgent (WDA) derlenmez, başlatılmaz, sorgulanmaz ve arıza halinde devreye girmez. Appium/XCUITest otomasyonu WDA kullanmaya devam eder. Tarayıcı ve cihaz arasındaki bağlantıyı Mercury yönetir. Video için mevcut WebRTC altyapısı, erişim için mevcut rezervasyon ve izleyici yetkileri korunur.

[Apple’ın Device Hub açıklaması](https://developer.apple.com/documentation/xcode/interacting-with-your-app-in-device-hub) gerçek ve sanal cihazların Mac’ten kontrolünü belgeliyor. Device Hub penceresini web uygulamasına gömen veya canlı dokunmaları dışarıdan alan belgelenmiş bir Apple API’si bulamadım. Yerel Xcode 27.3 yardımında `devicectl device capture` ekran kaydı ve ekran görüntüsü, `simctl io` ise ekran seçimi, kayıt ve görüntü yakalama sunuyor. İkisinde de sürekli parmak olayları için bir komut görmedim. Aşağıdaki yollar Apple’ın sürümler arasında uyumluluk garantisi vermediği servisleri kullanıyor. Device Hub uygulamasının her sürümde tam olarak hangi servis çağrısını yaptığı doğrulanmadı.

| Hedef | Görüntü | Manuel giriş | İlk doğrulama |
|---|---|---|---|
| Fiziksel iPhone/iPad, iOS/iPadOS 27+ | Mercury CoreDevice DisplayService → HEVC → H.264 → WebRTC | CoreDevice HID Indigo, gerekirse UniversalHID | Tek medya oturumu sürerken parmakla kaydırma ve klavye |
| Xcode 27, iOS 27.2 simülatörü | CoreSimulator IOSurface → VideoToolbox → H.264 | idb DTUHID | Device Hub penceresi kapalıyken sürükleme |
| Xcode 27, iOS 18.6 simülatörü | Aynı görüntü yolunu dene | DTUHID erişimini ve gerçek olay teslimini ayrı sına | 27.2 sonucunu bu sürüme genelleme |
| Eski fiziksel cihaz | USB AVFoundation görüntüsü ayrıca denenebilir | Yerel HID desteği belirsiz | Giriş yoksa salt izleme veya yalnız otomasyon |

## Fiziksel cihaz

1. Mac ile [eşleşen cihazı](https://developer.apple.com/documentation/xcode/managing-your-simulated-and-physical-devices-in-device-hub), geliştirici modunu, uygun Developer Disk Image (DDI) durumunu ve Mercury tünelini kontrol et. [DDI sürümü sunulan servisleri değiştirir](https://github.com/doronz88/pymobiledevice3/blob/master/docs/guides/troubleshooting.md). Yalnız OS numarasından yetenek çıkarma. Ekran ve HID servislerinin bulunmasını ve kullanılabilmesini ayrı raporla.
2. [Mevcut yakalama kodu](../lib/units/ios-device/plugins/screen/native-h264-capture.js) seri numarasıyla DisplayService açıyor, akış desteğini sorguluyor, ekran 1 için HEVC alıp H.264 üretiyor. Bu yolu koru. Birden fazla izleyici aynı video kaynağını paylaşsın. Çoklu ekranda sabit 1 yerine aktif ekran kimliği, yönü ve içerik boyutu birlikte seçilsin.
3. İlk prototipte Mac üzerinde cihaz başına kalıcı bir Python yardımcı süreci kullan. Mercury tünelinden ilgili UDID’ye ait RSD adresi ve portuna erişilebildiğini önce doğrula. İkinci tüneli otomatik başlatma. [pymobiledevice3 HID uygulaması](https://github.com/doronz88/pymobiledevice3/blob/b6e6fe98216c3c69542147ff49bf4a2027f5bd61/pymobiledevice3/remote/core_device/hid_service.py) içindeki IndigoHIDService.send_digitizer ile başlangıç, konum ve bitiş gönder. Bu yol ekran oranı cinsinden 0–1 koordinat, ikinci parmak ve kenar hareketi taşıyor. [Projenin kullanım örnekleri](https://github.com/doronz88/pymobiledevice3/blob/master/docs/guides/cli-recipes.md#hid-input) bir ve iki parmak için ek medya oturumu gerekmediğini belirtiyor. Her hareket için CLI çalıştırmak gecikmeyi artırır ve parmak durumunu kaybettirir.
4. UniversalHID ayrı bir yol. Aynı kaynakta çoklu parmak ve sanal klavye desteği var. Bu yoldaki dokunma raporlarının uygulamaya ulaşması için aktif medya akışı gerekiyor. Hazır touch_session kendi yayınını açıyor. Mercury yayınının bu gereksinimi karşılayıp karşılamadığını cihazda ölç. İkinci yayın açmak mevcut görüntü ve kamera kullanımını etkileyebilir. Gerekirse video ve HID sahipliğini aynı sürece taşı. Klavyede Türkçe harfler, emoji, yapıştırma, tuş bırakma ve yazılım klavyesinin davranışını ayrı test et.
5. Bağımsız karşılaştırma için [pymobiledevice3 serve-web](https://github.com/doronz88/pymobiledevice3/blob/master/docs/guides/cli-recipes.md#screen-streaming-hevc-video) görüntü, dokunma ve klavyeyi birleştiriyor. Bunu izole bir cihazda, Mercury yayını kapalıyken, sadece yerel erişimle dene. Mercury yetkilendirmesini atlayan ikinci web sunucusu dağıtma. [ipb](https://github.com/ipbtools/ipb) alternatif bir Swift referansı. Belgelenen test matrisi sınırlı.

Mercury’nin kurulu appium-ios-remotexpc 6.2.6 kaynaklarında dokunma arayüzü bulamadım. [Appium ana dalındaki HidIndigoService](https://github.com/appium/appium-ios/blob/main/packages/remotexpc/src/services/ios/hid-indigo/index.ts) donanım tuşları sağlıyor. Bu tek başına parmak hareketlerini karşılamıyor. Python deneyi başarılı olursa süreci koruma veya aynı yeteneği Node tarafına taşıma kararını dağıtım maliyeti ve gecikme ölçümüyle ver.

## Simülatör

[Meta FBSimulatorControl](https://github.com/meta/idb/blob/main/FBSimulatorControl/README.md) ile [FBSimulatorVideo](https://github.com/meta/idb/blob/main/FBSimulatorVideo/README.md) ilk tercih. Mac’te uzun ömürlü bir Swift yardımcı süreci, UDID üzerinden çalışan simülatöre bağlanır. IOSurface karelerini VideoToolbox ile kodlayarak Mercury’nin H.264 paket sözleşmesine uyarlar. NAL birimi biçimi, SPS/PPS, anahtar kare isteği, boşta kalan ekrana sonradan bağlanan izleyici ve yön değişimindeki ilk kare test edilmeli. Görüntü değişmediğinde kare gelmemesi tek başına bağlantı kaybı sayılmamalı.

Xcode 27’de idb, eski SimulatorKit Indigo olaylarının güvenilirlik sorunları nedeniyle [DTUHID aktarımını](https://github.com/meta/idb/blob/319ff6456b0133e64c2f331c188c8370174d34d1/FBSimulatorControl/HID/SimulatorDigitizerHIDTransport.swift) kullanıyor. Kod tek ve çift parmak, fiziksel tuş ve klavye içeriyor. Gerçek cihazdaki CoreDevice HID Indigo ile simülatördeki eski Indigo taşıması farklıdır. Eski runtime’da DTUHID başarısız olduğunda WDA’ya geçme. Hangi yeteneğin eksik olduğunu göster.

Alternatif olarak [@appium/coresim](https://github.com/appium/appium-ios/blob/main/packages/coresim/README.md) Node üzerinden canlı video ve ekran seçimi sunuyor. İncelenen [HID arayüzü](https://github.com/appium/appium-ios/blob/main/packages/coresim/src/commands/hid.ts) tuş odaklı. Tek başına tam kontrol sağlamıyor. [AXe](https://github.com/cameroncooke/AXe) mevcut Duo desteği için karşılaştırma aracı. [Mercury kurulum notlarında](ios-setup.md) açık Duo’nun AXe görüntüsü yaklaşık 3–4 fps. İç/dış ekran geçişinde görüntü ile dokunmanın aynı ekrana yönlendiğini görmeden Duo desteğini ilan etme.

## Mercury’de yapılacak değişiklikler

| Mevcut nokta | Öneri |
|---|---|
| [Worker açılışı](../lib/units/ios-device/index.js#L152) WDAService.start, info.init ve wda.connect çağırıyor. [Provider](../lib/units/ios-provider/index.ts#L209) fiziksel cihaz portlarını erkenden iletiyor. | Hazır olmayı cihaz keşfi ve yetenek sorgusuna bağla. WDA port iletimini otomasyon süresine taşı. WDA kurulum hatası manuel cihazı çevrimdışı yapmasın. |
| [Cihaz bilgisi](../lib/units/ios-device/plugins/info/index.js) oturum, ekran, pil ve cihaz bilgisi için WDA kullanıyor. | Kimlik ve OS için CoreDevice/CoreSimulator, boyut ve yön için ekran bilgisi kullan. Pil gibi bulunamayan alanlar boş kalabilsin. |
| [Tarayıcı](../ui/src/store/device-connection.ts#L47) hem useDevice hem watchDevice içinde startRemoteConnect çağırıyor. [Ortak connector](../lib/units/base-device/support/connector.js#L67) URL istenirken de bağlantı başlatabiliyor. | iOS’ta iki manuel çağrıyı ayır. Salt izleyici görüntü yetkisini korusun. URL okuması veya izleme isteği otomasyon başlatamasın. Android ve Tizen davranışı korunsun. |
| [Ekran bağlantısı](../lib/units/ios-device/plugins/screen/stream.js) WDA oturumu, yön sorgusu ve kurtarma kullanıyor. [Kaynak seçimi](../lib/units/ios-device/plugins/screen/screen-capture.js#L12) native arızasında MJPEG’e düşüyor. | Manuel ekrandan WDA bağımlılığını tamamen çıkar. WebRTC başarısızsa yalnız WDA’sız kaynağı dene veya açık hata ver. Eski WebSocket istemcisi de WDA başlatamasın. |
| [Dokunma servisi](../ui/src/services/touch-service/touch-service.ts#L565) iOS kaydırmasını başlangıç, bitiş ve süreye dönüştürüyor. [WDA eklentisi](../lib/units/ios-device/plugins/wda/index.js) komutları karşılıyor. | Manuel olayları ayrı işleyiciye taşı. Parmak kalkmadan hareketleri ilet. Aynı hareketin sonunda eski kaydırma komutunu tekrar gönderme. |
| [Pano](../lib/units/ios-device/plugins/clipboard.js), ekran görüntüsü, URL, yön ve öğe ağacı işlemleri WDA kullanabiliyor. | Pano için devicectl pasteboard veya simctl desteğini sına. Ekran görüntüsünü mevcut kareden al. Karşılığı olmayan işlevi devre dışı göster. WDA gerektiren öğe ağacını otomasyon kapsamına taşı. |
| [Otomasyon proxy’si](../lib/units/ios-device/plugins/wda/connect.js#L61), [API](../lib/units/api/helpers/useDevice.js#L108) ve [MCP](../lib/units/api/mcp.js#L93) hazır WDA adresi bekliyor. | Yetkili otomasyon talebinde WDA’yı tek sefer başlat, hazır olmasını bekle ve mevcut webDriverAgentUrl sözleşmesini koru. Soğuk başlatma için API zaman aşımını test et. |
| [Başlatma betiği](../scripts/start-ios-provider.sh#L126) genel WebDriverAgentRunner temizliği yapıyor. | Sadece ilgili rezervasyona ait süreci durdur. Başka cihazda devam eden Appium testini kesme. |

## Oturum ve giriş kuralları

- Boşta yalnız keşif çalışır. İzlemede video açılır. Manuel kontrolde video ve tek yetkili giriş sahibi bulunur. Otomasyonda WDA tek yazardır ve yetkili izleyiciler native videoyu izleyebilir. Kullanıcı manuel kontrolü bırakmadan otomasyona sessizce geçilmez.
- Yetkiyi sunucuda her giriş kanalında doğrula. Yardımcı süreçlere yalnız yerel IPC üzerinden ulaş. Cihaz, rezervasyon ve bağlantı nesli eşleşmeyen olayları reddet. Otomasyon sona erince proxy, iletim, WDA süreci ve yeniden başlatma zamanlayıcılarını kapat. Manuel görüntüyü açık tutmak WDA ömrünü uzatmasın.
- Tarayıcıda gerçek video alanı dışındaki tıklamaları yok say. Siyah kenarları, kırpma ve video dolgularını çıkar. Yön dönüşümünü yalnız bir katmanda uygula. Temas kimliği, sıra, ekran kimliği ve geometri sürümünü taşı. Kuyruk dolduğunda yalnız ardışık hareketleri birleştir. Başlangıç ve bitiş kaybolmasın. Sekme kapanması, yön değişmesi veya sahiplik kaybında tüm basılı tuş ve parmakları bırak.

## Deney ve kabul planı

1. Yalıtılmış test cihazında WDA’nın çalışmadığını doğrula. Worker başlangıcı, listeleme, izleme, kontrol, yeniden bağlanma ve hata senaryolarında WDA başlatma, /status, /session ve MJPEG çağrı sayaçları sıfır kalmalı.
2. Gerçek iOS 27+ cihazda Mercury videosu sürerken tek HID bağlantısıyla bir kaydırıcıyı tut, hareket ettir, duraklat, geri çek ve bırak. Değer parmak kalkmadan değişmeli. Giriş servisi yanıtını başarı saymak yerine ekrandaki etkiyi doğrula. Kamera açıkken, kilit sonrası ve tünel yenilendiğinde ayrıca dene.
3. iOS 27.2 ve 18.6 simülatörlerinde aynı testi ayrı çalıştır. Köşeler, 90/180/270 derece, uzun basma, iki parmak, Türkçe metin ve iki eşzamanlı cihazı kontrol et. Cihazlar birbirinin olaylarını almamalı.
4. İzleyici varken Appium başlat. İkinci izleyicinin bağlanması WDA oturum kimliğini değiştirmemeli. Manuel dokunma engellenmeli. Test sonu, iptal, zaman aşımı ve bağlantı kopmasında kaynakların kapandığını doğrula.
5. Aynı cihaz, ağ ve çözünürlükte mevcut WDA ve yeni yolu karşılaştır. İlk kare süresi, hareket sırasında FPS, girişten tarayıcıdaki ilk değişen kareye p50/p95 süre, işlemci, bellek, video kodlayıcı yükü ve kesinti sayısını kaydet. Bunlar ölçüm planıdır, elde edilmiş performans sonucu yok.

## Kanıt sınırı

Yerel macOS ve Xcode 27.3, simülatör runtime listesi ve proje kaynakları incelendi. İnceleme sırasında açık simülatör veya bağlı durumda görünen fiziksel cihaz bulunmadı. Canlı oturum açılmadı. Referanslar kaynak kod düzeyinde incelendi. Özellikle Mercury tüneliyle HID uyumu, Xcode 27.3’teki özel servisler ve iOS 18.6 simülatör desteği deney bekliyor. Dağıtımdan önce seçilen bağımlılık sürümleri sabitlenmeli ve lisansları gözden geçirilmeli.
