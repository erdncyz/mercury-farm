# Android Devices (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

Android devices are handled by the `mercury-provider` Docker service. It talks
to the Mac's ADB server, so the Mac needs `adb` (installed in
[Installation, step 1](./getting-started.md#step-1--install-the-prerequisites)
with `brew install --cask android-platform-tools`).

### Step 1 — Prepare every phone or tablet

1. Turn on **Developer options**: in **Settings → About phone** tap **Build
   number** seven times. On Samsung devices it is one level deeper, under
   **Software information**. On Xiaomi, Redmi and POCO devices tap **OS version**
   (older ones: **MIUI version**) instead; **Developer options** are then under
   **Settings → Additional settings**.
2. In **Settings → Developer options** turn on **USB debugging** and **Stay
   awake** (screen stays on while charging).
3. Optional but recommended: turn on **Disable adb authorization timeout**, so
   Android does not forget the Mac's key after 7 days.
4. On Samsung devices with **Auto Blocker** (**Settings → Security and
   privacy**), turn it off; it blocks USB commands.
5. Connect the device to the Mac with a **data** cable and run `adb devices` on
   the Mac. The device then asks *Allow USB debugging?*: tick **Always allow from
   this computer** and tap **Allow**.

### Step 2 — Prepare an Android TV (optional)

1. In **Settings → Device Preferences → About** select **Build** seven times
   (newer TVs: **Settings → System → About**, **Android TV OS build**), then turn
   on **Developer options → USB debugging**.
2. Connect it with USB and accept the key prompt as above. If the cable stays,
   nothing else is needed.

To use the TV **without a cable**, put it on the same network as the Mac:

1. Look up the TV's IP address in its network settings and give it a fixed one
   in your router.
2. With the USB cable still attached, run `adb tcpip 5555`
   (`adb -s SERIAL tcpip 5555` when other devices are connected), then remove
   the cable.
3. Add the address to `~/.mercury-farm/config/variables.env`; separate several
   with commas:

   ```bash
   MERCURY_ADB_NETWORK_DEVICES=192.168.1.50:5555
   ```

4. Run `~/.mercury-farm/mercury up`. Mercury connects to the TV and connects
   again whenever it comes back. If the TV asks for the key again, accept it.

If the TV stops answering after a restart, repeat `adb tcpip 5555`. TVs with
Android 13 or later can use **Developer options → Wireless debugging** instead:
pair once on the Mac with `adb pair`; such a TV needs no address in the settings.

### Step 3 — Verify

```bash
adb devices
```

Every device must show `device`. `unauthorized` means the key prompt was not
accepted on the device; unlock it and accept the prompt. The device then
appears in Mercury's **Devices** page within a few seconds.

The command also starts the ADB server of the Mac. After a restart of the Mac the
server does not start by itself, so run `adb devices` again.

If `adb devices` lists a device but Mercury does not, Docker cannot reach the
Mac's ADB server. On a **trusted network** set
`MERCURY_ADB_DOCKER_ACCESS=true` in `~/.mercury-farm/config/variables.env` and
run `~/.mercury-farm/mercury up`. This makes the ADB server listen on the local
network (TCP 5037). With this setting, run `~/.mercury-farm/mercury up` instead of
`adb devices` after a restart of the Mac.

### Use a device

Click **Use** on the device. The screen streams over H.264/WebRTC; you can tap,
swipe, type, use the hardware buttons and drop an `.apk` on **Upload** in the
**Dashboard** tab to install it. An Android TV gets the arrow and OK keys of its
remote below the screen.

While you use a device, Mercury's own keyboard is the selected one, because what
you type reaches the device through it. Beside a physical keyboard, which every
emulator has, Android would not show it; Mercury therefore turns on Android's
setting to show the on-screen keyboard there as well.

### Connect from your own machine with ADB

The device's endpoint (`HOST:PORT`) is shown while you use it, and returned by
the [Automation API](./automation-api.md) as `remoteConnectUrl`.

```bash
adb connect 192.168.1.100:12010
adb devices
```

If your account has ADB keys under **Settings → Keys → ADB keys**, add your
machine's `~/.android/adbkey.pub` there first; Mercury rejects keys it does not
know.

### Reach a service on your computer

**Advanced → Port forwarding** on the control page lets an app on the device
reach a service on your computer, for example an API you are working on. With
device port `8080`, target host `192.168.1.20` and target port `3000`, the app
opens `http://localhost:8080` and gets the answer of `192.168.1.20:3000`.

- Enter the IP address of your computer as the target host. `localhost` means
  your computer, too, but Mercury cannot know its address when it runs in
  Docker Desktop on a Mac.
- The Mercury server makes the connection, so it has to be able to reach the
  target. If nothing answers there, the page says so. Mercury's own services,
  such as its database, cannot be reached this way.
- The device port has to be 1024 or higher. All ports are closed when you stop
  using the device.

### Android with Appium

The managed Appium server on the Mercury Mac runs `adb connect` itself, so test
machines only need the Appium URL ([Appium](./appium-integration.md)). On a new
installation without iOS devices, run `~/.mercury-farm/mercury appium` once (with
iOS devices, `mercury ios-auto` installs Appium). `mercury appium` and every
`mercury update` prepare the Mercury Mac:

- **Java 17** (Eclipse Temurin) and the Android SDK **build-tools** are
  installed into `~/.mercury-farm/android`, without `sudo`. An Android Studio
  SDK (`~/Library/Android/sdk`, or `ANDROID_HOME`) and an installed Java 17+
  are used instead when present. The SDK reuses the Mac's own `adb`, so the
  devices Mercury serves are never disconnected by a second ADB server.
- The **Mercury Mac's ADB key** is trusted while a device is reserved, so no
  user has to add it under **Settings → Keys → ADB keys**.

`~/.mercury-farm/mercury status` shows both as `Android Appium: ready` and
`Mercury Mac ADB key: trusted for Appium`.

A Mac installed with `--android-only` can lack Node.js, which Appium needs. Then
run:

```bash
bash ~/.mercury-farm/current/scripts/node-runtime.sh install
~/.mercury-farm/mercury appium
```

**Xiaomi, Redmi and POCO (MIUI / HyperOS):** turn on **Developer options →
Install via USB** and **USB debugging (Security settings)** once on the device
(both need a Mi account). Otherwise the device silently blocks the helper apps
Appium installs, and sessions fail with *Cannot start the 'io.appium.settings'
application*.

Errors and fixes: [Troubleshooting](./troubleshooting.md#android).

---

## Türkçe

Android cihazları `mercury-provider` Docker servisi yönetir. Bu servis Mac'teki
ADB sunucusuyla konuşur; bu yüzden Mac'te `adb` gerekir
([Kurulum, adım 1](./getting-started.md#adım-1--gereksinimleri-kur)'de
`brew install --cask android-platform-tools` ile kurulur).

### Adım 1 — Her telefonu veya tableti hazırla

1. **Geliştirici seçenekleri**'ni açın: **Ayarlar → Telefon hakkında** altında
   **Derleme numarası**'na yedi kez dokunun. Samsung cihazlarda bir alt sayfada,
   **Yazılım bilgileri** altındadır ve adı **Yapım numarası**'dır. Xiaomi, Redmi ve
   POCO cihazlarda bunun yerine **OS sürümü**'ne (eskilerde **MIUI sürümü**'ne)
   dokunun; **Geliştirici seçenekleri** bu cihazlarda **Ayarlar → Ek ayarlar**
   altındadır.
2. **Ayarlar → Geliştirici seçenekleri**'nde **USB hata ayıklama** ve **Uyanık
   kal** (şarj olurken ekran açık kalır) seçeneklerini açın.
3. İsteğe bağlı ama önerilir: **ADB yetkilendirme zaman aşımını devre dışı bırak**
   seçeneğini açın; Android Mac'in anahtarını 7 gün sonra unutmaz.
4. **Otomatik Engelleyici** (Auto Blocker) olan Samsung cihazlarda (**Ayarlar →
   Güvenlik ve gizlilik**) bunu kapatın; USB komutlarını engeller.
5. Cihazı Mac'e **veri** kablosuyla bağlayın ve Mac'te `adb devices` çalıştırın.
   Cihaz bunun üzerine *USB hata ayıklamaya izin verilsin mi?* diye sorar: **Bu
   bilgisayardan her zaman izin ver**'i işaretleyip **İzin ver**'e dokunun.

### Adım 2 — Android TV hazırla (isteğe bağlı)

1. **Ayarlar → Cihaz Tercihleri → Hakkında** altında **Yapı**'yı yedi kez seçin
   (yeni TV'lerde **Ayarlar → Sistem → Hakkında**, **Android TV OS derlemesi**),
   sonra **Geliştirici seçenekleri → USB hata ayıklama**'yı açın.
2. USB ile bağlayıp anahtar sorusunu yukarıdaki gibi onaylayın. Kablo takılı
   kalacaksa başka bir şey gerekmez.

TV'yi **kablosuz** kullanmak için Mac ile aynı ağa bağlayın:

1. TV'nin IP adresini ağ ayarlarından öğrenin ve yönlendiricinizde ona sabit bir
   adres verin.
2. USB kablosu hâlâ takılıyken `adb tcpip 5555` çalıştırın (başka cihazlar da
   bağlıysa `adb -s SERİ_NO tcpip 5555`), sonra kabloyu çıkarın.
3. Adresi `~/.mercury-farm/config/variables.env` dosyasına ekleyin; birden
   fazlaysa virgülle ayırın:

   ```bash
   MERCURY_ADB_NETWORK_DEVICES=192.168.1.50:5555
   ```

4. `~/.mercury-farm/mercury up` çalıştırın. Mercury TV'ye bağlanır ve TV her geri
   geldiğinde yeniden bağlanır. TV anahtarı yeniden sorarsa onaylayın.

TV yeniden başladıktan sonra yanıt vermezse `adb tcpip 5555`'i yineleyin. Android
13 ve üstü TV'lerde bunun yerine **Geliştirici seçenekleri → Kablosuz hata
ayıklama** kullanılabilir: Mac'te bir kez `adb pair` ile eşleştirin; böyle bir
TV'nin adresini ayarlara yazmak gerekmez.

### Adım 3 — Doğrula

```bash
adb devices
```

Her cihaz `device` göstermelidir. `unauthorized`, anahtar sorusunun cihazda
onaylanmadığı anlamına gelir; kilidi açıp soruyu onaylayın. Cihaz birkaç saniye
içinde Mercury'nin **Devices** sayfasında görünür.

Bu komut Mac'in ADB sunucusunu da başlatır. Mac yeniden başladığında sunucu
kendiliğinden açılmaz; `adb devices` komutunu yeniden çalıştırın.

`adb devices` cihazı listeliyor ama Mercury göstermiyorsa Docker, Mac'in ADB
sunucusuna ulaşamıyordur. **Güvenilir bir ağda**
`~/.mercury-farm/config/variables.env` içinde
`MERCURY_ADB_DOCKER_ACCESS=true` yapıp `~/.mercury-farm/mercury up`
çalıştırın. Bu, ADB sunucusunu yerel ağda dinletir (TCP 5037). Bu ayar açıkken Mac
yeniden başladıktan sonra `adb devices` yerine `~/.mercury-farm/mercury up`
çalıştırın.

### Cihazı kullan

Cihazda **Use**'a tıklayın. Ekran H.264/WebRTC ile gelir; dokunabilir,
kaydırabilir, yazabilir, donanım tuşlarını kullanabilir ve **Dashboard**
sekmesindeki **Upload** alanına bir `.apk` bırakarak kurabilirsiniz. Android
TV'de kumandanın yön ve OK tuşları ekranın altındadır.

Cihazı kullanırken Mercury'nin kendi klavyesi seçilidir, çünkü yazdıklarınız cihaza
onun üzerinden ulaşır. Fiziksel klavye varken Android bu klavyeyi göstermez;
emülatörlerde hep fiziksel klavye vardır. Bu yüzden Mercury, Android'in ekran
klavyesini o durumda da gösteren ayarını açar.

### Kendi makinenden ADB ile bağlan

Cihazın adresi (`HOST:PORT`) kullanırken görünür; [Automation
API](./automation-api.md#türkçe) de onu `remoteConnectUrl` olarak döner.

```bash
adb connect 192.168.1.100:12010
adb devices
```

Hesabınızda **Settings → Keys → ADB keys** altında ADB anahtarı varsa önce
makinenizin `~/.android/adbkey.pub` dosyasını oraya ekleyin; Mercury tanımadığı
anahtarları reddeder.

### Bilgisayarındaki bir servise eriş

Kontrol sayfasındaki **Advanced → Port forwarding**, cihazdaki bir uygulamanın
bilgisayarınızdaki bir servise, örneğin üzerinde çalıştığınız bir API'ye
ulaşmasını sağlar. Cihaz portu `8080`, hedef host `192.168.1.20` ve hedef port
`3000` ise uygulama `http://localhost:8080` adresini açar ve
`192.168.1.20:3000`'in cevabını alır.

- Hedef host olarak bilgisayarınızın IP adresini yazın. `localhost` da sizin
  bilgisayarınız demektir, ama Mercury Mac'te Docker Desktop içinde çalışırken
  onun adresini bilemez.
- Bağlantıyı Mercury sunucusu kurar; bu yüzden hedefe ulaşabilmesi gerekir.
  Hedeften yanıt gelmezse sayfa bunu yazar. Mercury'nin veritabanı gibi kendi
  servislerine bu yolla ulaşılamaz.
- Cihaz portu 1024 veya daha büyük olmalıdır. Cihazı bıraktığınızda bütün
  portlar kapanır.

### Appium ile Android

Mercury Mac'indeki yönetilen Appium sunucusu `adb connect`'i kendisi yapar; test
makinelerinin yalnızca Appium adresine ihtiyacı vardır
([Appium](./appium-integration.md#türkçe)). iOS cihazı olmayan yeni bir kurulumda
bir kez `~/.mercury-farm/mercury appium` çalıştırın (iOS cihaz varsa Appium'u
`mercury ios-auto` kurar). `mercury appium` ve her `mercury update` Mercury
Mac'ini hazırlar:

- **Java 17** (Eclipse Temurin) ve Android SDK **build-tools** `sudo`
  gerekmeden `~/.mercury-farm/android` altına kurulur. Varsa Android Studio
  SDK'sı (`~/Library/Android/sdk` veya `ANDROID_HOME`) ve kurulu Java 17+
  kullanılır. SDK, Mac'in kendi `adb`'sini kullanır; böylece ikinci bir ADB
  sunucusu Mercury'nin cihazlarını düşürmez.
- **Mercury Mac'inin ADB anahtarı** cihaz ayrıldığı sürece güvenilir kabul
  edilir; kimsenin onu **Settings → Keys → ADB keys**'e eklemesi gerekmez.

`~/.mercury-farm/mercury status` ikisini `Android Appium: ready` ve
`Mercury Mac ADB key: trusted for Appium` olarak gösterir.

`--android-only` ile kurulan bir Mac'te Appium'un ihtiyaç duyduğu Node.js
olmayabilir. O zaman çalıştırın:

```bash
bash ~/.mercury-farm/current/scripts/node-runtime.sh install
~/.mercury-farm/mercury appium
```

**Xiaomi, Redmi ve POCO (MIUI / HyperOS):** cihazda bir kez **Geliştirici
seçenekleri → USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik
ayarları)** seçeneklerini açın (ikisi de Mi hesabı ister). Aksi halde cihaz
Appium'un kurduğu yardımcı uygulamaları sessizce engeller ve oturumlar *Cannot
start the 'io.appium.settings' application* hatası verir.

Hatalar ve çözümleri: [Sorun giderme](./troubleshooting.md#android-1).
