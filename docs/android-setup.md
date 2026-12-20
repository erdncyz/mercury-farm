# Android Devices (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

Android devices are handled by the `mercury-provider` Docker service. It talks
to the Mac's ADB server, so the Mac needs `adb` (installed in
[Installation, step 1](./getting-started.md#step-1--install-the-prerequisites)
with `brew install --cask android-platform-tools`).

### Step 1 — Prepare every phone or tablet

1. Turn on **Developer options**: **Settings → About phone → Software
   information**, tap **Build number** seven times.
2. In **Settings → Developer options** turn on **USB debugging** and **Stay
   awake** (screen stays on while charging).
3. Optional but recommended: turn on **Disable adb authorization timeout**, so
   Android does not forget the Mac's key after 7 days.
4. On Samsung devices with **Auto Blocker** (**Settings → Security and
   privacy**), turn it off; it blocks USB commands.
5. Connect the device to the Mac with a **data** cable. On *Allow USB
   debugging?* tick **Always allow from this computer** and tap **Allow**.

### Step 2 — Prepare an Android TV (optional)

**Settings → Device Preferences → About**, select **Build** seven times, then
**Developer options → USB debugging**. Connect it with USB and accept the key
prompt as above.

### Step 3 — Verify

```bash
adb devices
```

Every device must show `device`. `unauthorized` means the key prompt was not
accepted on the device; unlock it and accept the prompt. The device then
appears in Mercury's **Devices** page within a few seconds.

If `adb devices` lists a device but Mercury does not, Docker cannot reach the
Mac's ADB server. On a **trusted network** set
`MERCURY_ADB_DOCKER_ACCESS=true` in `~/.mercury-farm/config/variables.env` and
run `~/.mercury-farm/mercury up`. This makes the ADB server listen on the local
network (TCP 5037).

### Use a device

Click **Use** on the device. The screen streams over H.264/WebRTC; you can tap,
swipe, type, use the hardware buttons and drop an `.apk` on **App Upload** to
install it.

### Connect from your own machine with ADB

The device's endpoint (`HOST:PORT`) is shown while you use it, and returned by
the [Automation API](./automation-api.md) as `remoteConnectUrl`.

```bash
adb connect 192.168.1.100:12010
adb devices
```

If your account has ADB keys under **Settings → Keys → ADB Keys**, add your
machine's `~/.android/adbkey.pub` there first; Mercury rejects keys it does not
know.

### Android with Appium

The managed Appium server on the Mercury Mac runs `adb connect` itself, so test
machines only need the Appium URL ([Appium](./appium-integration.md)). There is
nothing to set up by hand: `mercury update` (and `mercury appium`) prepare the
Mercury Mac:

- **Java 17** (Eclipse Temurin) and the Android SDK **build-tools** are
  installed into `~/.mercury-farm/android`, without `sudo`. An Android Studio
  SDK (`~/Library/Android/sdk`, or `ANDROID_HOME`) and an installed Java 17+
  are used instead when present. The SDK reuses the Mac's own `adb`, so the
  devices Mercury serves are never disconnected by a second ADB server.
- The **Mercury Mac's ADB key** is trusted while a device is reserved, so no
  user has to add it under **Settings → Keys → ADB Keys**.

`~/.mercury-farm/mercury status` shows both as `Android Appium: ready` and
`Mercury Mac ADB key: trusted for Appium`.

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

1. **Geliştirici seçenekleri**'ni açın: **Ayarlar → Telefon hakkında → Yazılım
   bilgileri**, **Yapım numarası**'na yedi kez dokunun.
2. **Ayarlar → Geliştirici seçenekleri**'nde **USB hata ayıklama** ve **Uyanık
   kal** (şarj olurken ekran açık kalır) seçeneklerini açın.
3. İsteğe bağlı ama önerilir: **ADB yetkilendirme zaman aşımını devre dışı bırak**
   seçeneğini açın; Android Mac'in anahtarını 7 gün sonra unutmaz.
4. **Otomatik Engelleyici** (Auto Blocker) olan Samsung cihazlarda (**Ayarlar →
   Güvenlik ve gizlilik**) bunu kapatın; USB komutlarını engeller.
5. Cihazı Mac'e **veri** kablosuyla bağlayın. *USB hata ayıklamaya izin
   verilsin mi?* sorusunda **Bu bilgisayardan her zaman izin ver**'i işaretleyip
   **İzin ver**'e dokunun.

### Adım 2 — Android TV hazırla (isteğe bağlı)

**Ayarlar → Cihaz Tercihleri → Hakkında**, **Yapım**'ı yedi kez seçin, sonra
**Geliştirici seçenekleri → USB hata ayıklama**'yı açın. USB ile bağlayıp
anahtar sorusunu yukarıdaki gibi onaylayın.

### Adım 3 — Doğrula

```bash
adb devices
```

Her cihaz `device` göstermelidir. `unauthorized`, anahtar sorusunun cihazda
onaylanmadığı anlamına gelir; kilidi açıp soruyu onaylayın. Cihaz birkaç saniye
içinde Mercury'nin **Devices** sayfasında görünür.

`adb devices` cihazı listeliyor ama Mercury göstermiyorsa Docker, Mac'in ADB
sunucusuna ulaşamıyordur. **Güvenilir bir ağda**
`~/.mercury-farm/config/variables.env` içinde
`MERCURY_ADB_DOCKER_ACCESS=true` yapıp `~/.mercury-farm/mercury up`
çalıştırın. Bu, ADB sunucusunu yerel ağda dinletir (TCP 5037).

### Cihazı kullan

Cihazda **Use**'a tıklayın. Ekran H.264/WebRTC ile gelir; dokunabilir,
kaydırabilir, yazabilir, donanım tuşlarını kullanabilir ve **App Upload**'a bir
`.apk` bırakarak kurabilirsiniz.

### Kendi makinenden ADB ile bağlan

Cihazın adresi (`HOST:PORT`) kullanırken görünür; [Automation
API](./automation-api.md#türkçe) de onu `remoteConnectUrl` olarak döner.

```bash
adb connect 192.168.1.100:12010
adb devices
```

Hesabınızda **Settings → Keys → ADB Keys** altında ADB anahtarı varsa önce
makinenizin `~/.android/adbkey.pub` dosyasını oraya ekleyin; Mercury tanımadığı
anahtarları reddeder.

### Appium ile Android

Mercury Mac'indeki yönetilen Appium sunucusu `adb connect`'i kendisi yapar; test
makinelerinin yalnızca Appium adresine ihtiyacı vardır
([Appium](./appium-integration.md#türkçe)). Elle kurulacak bir şey yoktur:
`mercury update` (ve `mercury appium`) Mercury Mac'ini hazırlar:

- **Java 17** (Eclipse Temurin) ve Android SDK **build-tools** `sudo`
  gerekmeden `~/.mercury-farm/android` altına kurulur. Varsa Android Studio
  SDK'sı (`~/Library/Android/sdk` veya `ANDROID_HOME`) ve kurulu Java 17+
  kullanılır. SDK, Mac'in kendi `adb`'sini kullanır; böylece ikinci bir ADB
  sunucusu Mercury'nin cihazlarını düşürmez.
- **Mercury Mac'inin ADB anahtarı** cihaz ayrıldığı sürece güvenilir kabul
  edilir; kimsenin onu **Settings → Keys → ADB Keys**'e eklemesi gerekmez.

`~/.mercury-farm/mercury status` ikisini `Android Appium: ready` ve
`Mercury Mac ADB key: trusted for Appium` olarak gösterir.

**Xiaomi, Redmi ve POCO (MIUI / HyperOS):** cihazda bir kez **Geliştirici
seçenekleri → USB üzerinden yükle** ve **USB hata ayıklama (Güvenlik
ayarları)** seçeneklerini açın (ikisi de Mi hesabı ister). Aksi halde cihaz
Appium'un kurduğu yardımcı uygulamaları sessizce engeller ve oturumlar *Cannot
start the 'io.appium.settings' application* hatası verir.

Hatalar ve çözümleri: [Sorun giderme](./troubleshooting.md#android-1).
