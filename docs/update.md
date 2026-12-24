# Update and Roll Back (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### Update to the latest release

1. Open Terminal on the Mercury Mac. Over SSH, connect with `ssh -t` so `sudo`
   can ask for a password.
2. Run:

   ```bash
   ~/.mercury-farm/mercury update
   ```

3. If `sudo` asks for your macOS password, enter it. This happens only when the
   RemoteXPC tunnel for the iOS 27+ screen has to be installed, renewed or
   started again.
4. Check the result:

   ```bash
   ~/.mercury-farm/mercury version
   ~/.mercury-farm/mercury status
   ```

5. Reload open Mercury browser tabs.

### What the update does

- Downloads the latest GitHub Release, verifies its checksum and pins the
  digest of the matching `ghcr.io/erdncyz/mercury-farm:vX.Y.Z` image.
- Restarts the Docker services with the new image. In these seconds a page that
  somebody opens says *Mercury is starting…* and then opens by itself. A page that
  is already open says *No connection to Mercury* and reconnects.
- On iOS hosts: installs the Node.js version the release runs on if it is not
  there yet, redeploys the iOS provider and updates the RemoteXPC tunnel. Builds
  the iOS 27+ touch input helper when it is missing or its source changed, and
  the simulator helper when simulators are switched on and it is missing.
  Installs or updates the managed Appium server and its Mercury plugin.
- On hosts with Android devices: installs Java 17 and the Android SDK
  build-tools for Appium into `~/.mercury-farm/android` (no `sudo`) and makes
  Mercury trust the Mac's own ADB key, so Android tests through Mercury's
  Appium need no manual setup.
- Keeps `config/variables.env`, the MongoDB volume and the WebDriverAgent
  signing team in `.ios-provider.env`, so iOS devices keep working without
  opening Xcode.

If `status` shows `WDA signing team: not set`, save it once with
`~/.mercury-farm/mercury wda-signing TEAM_ID` (see
[iOS devices](./ios-setup.md#step-3--save-the-webdriveragent-signing-team)).

If no password is entered, or there is no terminal, the update still completes
and prints a warning. A tunnel that is already running keeps running. Without
one, iOS 27+ and tvOS 27+ devices show no screen until you run
`~/.mercury-farm/mercury ios-tunnel install`.

### Safety

Mercury checks every long-running service and the UI before it completes an
update. If a check fails, it restores the previous release, image, Docker stack
and iOS provider. An interrupted update is recovered by the next `mercury`
command.

### Install or roll back to an exact version

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --version v0.27.0
~/.mercury-farm/mercury up
```

On a Mac where the iOS provider is already set up, the installer refreshes it
to the installed version by itself. Only on a new iOS host, also run:

```bash
~/.mercury-farm/mercury ios-auto
```

Android-only hosts add `--android-only` to the installer and skip `ios-auto`.
Reload open Mercury tabs afterwards.
Release notes for every version are in the [CHANGELOG](../CHANGELOG.md) and on
the [Releases page](https://github.com/erdncyz/mercury-farm/releases).

---

## Türkçe

### En son sürüme güncelle

1. Mercury Mac'inde Terminal'i açın. SSH ile bağlanıyorsanız `sudo`'nun şifre
   sorabilmesi için `ssh -t` kullanın.
2. Çalıştırın:

   ```bash
   ~/.mercury-farm/mercury update
   ```

3. `sudo` macOS şifrenizi sorarsa girin. Bu yalnızca iOS 27+ ekranı için
   RemoteXPC tünelinin kurulması, yenilenmesi ya da yeniden başlatılması
   gerektiğinde olur.
4. Sonucu kontrol edin:

   ```bash
   ~/.mercury-farm/mercury version
   ~/.mercury-farm/mercury status
   ```

5. Açık Mercury sekmelerini yenileyin.

### Güncelleme ne yapar

- En son GitHub Release'i indirir, checksum'ını doğrular ve aynı sürümdeki
  `ghcr.io/erdncyz/mercury-farm:vX.Y.Z` image'ının digest'ini sabitler.
- Docker servislerini yeni image ile yeniden başlatır. O saniyelerde açılan bir
  sayfada *Mercury is starting…* (*Mercury başlıyor…*) yazar ve sayfa sonra
  kendiliğinden açılır. Önceden açık olan bir sayfada *No connection to Mercury*
  (*Mercury ile bağlantı yok*) yazar ve sayfa yeniden bağlanır.
- iOS host'larında: gereken Node.js sürümü yoksa onu kurar, iOS provider'ı
  yeniden kurar ve RemoteXPC tünelini günceller. iOS 27+ dokunma yardımcısını
  eksikse ya da kaynağı değiştiyse, simülatör yardımcısını ise simülatörler açık
  ve yardımcı eksikse derler. Yönetilen Appium sunucusunu ve Mercury eklentisini
  kurar ya da günceller.
- Android cihazlı host'larda: Appium için Java 17 ve Android SDK build-tools'u
  `~/.mercury-farm/android` altına kurar (`sudo` gerekmez) ve Mercury'nin Mac'in
  kendi ADB anahtarına güvenmesini sağlar; Mercury'nin Appium'u üzerinden
  Android testleri elle kurulum gerektirmez.
- `config/variables.env`, MongoDB volume'u ve `.ios-provider.env` içindeki
  WebDriverAgent imzalama ekibi korunur; iOS cihazlar Xcode açmadan çalışmaya
  devam eder.

`status` `WDA signing team: not set` gösterirse ekibi bir kez
`~/.mercury-farm/mercury wda-signing TEAM_ID` ile kaydedin (bkz.
[iOS cihazlar](./ios-setup.md#adım-3--webdriveragent-imzalama-ekibini-kaydet)).

Şifre girilmezse ya da terminal yoksa güncelleme yine tamamlanır ve bir uyarı
yazar. Çalışan bir tünel varsa çalışmaya devam eder; yoksa iOS 27+ ve tvOS 27+
cihazlar `~/.mercury-farm/mercury ios-tunnel install` çalıştırılana kadar ekran
göstermez.

### Güvenlik

Mercury güncellemeyi bitirmeden önce tüm kalıcı servisleri ve arayüzü kontrol
eder. Bir kontrol başarısız olursa önceki sürümü, image'ı, Docker stack'i ve iOS
provider'ı geri yükler. Yarıda kalan güncelleme sonraki `mercury` komutunda
kurtarılır.

### Belirli bir sürümü kur veya geri dön

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --version v0.27.0
~/.mercury-farm/mercury up
```

iOS provider'ı zaten kurulu olan bir Mac'te kurucu onu kurulan sürüme kendisi
yeniler. Yalnızca yeni bir iOS host'unda şunu da çalıştırın:

```bash
~/.mercury-farm/mercury ios-auto
```

Yalnızca Android kullanan host'lar kurucuya `--android-only` ekler ve
`ios-auto`'yu atlar. Ardından açık Mercury sekmelerini yenileyin. Her sürümün
notları [CHANGELOG](../CHANGELOG.md) dosyasında ve
[Releases sayfasında](https://github.com/erdncyz/mercury-farm/releases).
