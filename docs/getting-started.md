# Installation (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

### How Mercury runs

| Part | Runs | Started by |
|---|---|---|
| Web UI, API, database and the **Android** provider | Docker Desktop on the Mac | `mercury up` |
| **iOS** provider, RemoteXPC tunnel, Appium server | Natively on the Mac (Xcode needs USB access) | `mercury ios-auto` |

A GitHub Release supplies the host files and pins the matching
`ghcr.io/erdncyz/mercury-farm:vX.Y.Z` image by digest, so both parts always run
the same version. You do not clone this repository.

Run every command **in Terminal on the Mac that the devices are plugged into**,
as the logged-in user. Do not prefix them with `sudo`; commands that need
administrator rights ask for your macOS password themselves.

### Step 1 — Install the prerequisites

Install [Homebrew](https://brew.sh/) if `brew --version` fails, then:

```bash
brew install --cask docker
brew install --cask android-platform-tools
open -a Docker
```

At its first start, Docker Desktop asks you to accept its terms; you can skip the
sign-in. Wait until it says that it is running.

In Docker Desktop 4.97 or later, turn on **Settings → Advanced → Allow privileged port forwarding to external machines** and click **Apply**. Mercury's
address uses the ports 80 and 443, and Docker opens those to the network only
with this setting. If it is off, `mercury up` says so.

**iOS hosts only:**

1. Install the full **Xcode** from the App Store. The Command Line Tools alone
   cannot build WebDriverAgent. Open Xcode once and let it install its
   components.
2. Select Xcode and accept its license:

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   xcodebuild -runFirstLaunch
   ```

3. In **Xcode → Settings → Apple Accounts** (older versions: **Accounts**), add the
   Apple ID of the team that signs WebDriverAgent; a free Apple ID works for a few
   devices. Select the team and create a signing certificate if it has none yet:
   **Manage Certificates → + → Apple Development**.
4. Install the host tools:

   ```bash
   brew install libimobiledevice
   ```

   You do not need to install Node.js: the installer puts the version Mercury
   runs on in `~/.mercury-farm/node`.

### Step 2 — Install Mercury

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
```

Android only (no Node.js or Xcode needed):

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --android-only
```

The installer verifies the release checksum and installs into `~/.mercury-farm`.
npm deprecation warnings during the install are expected.

### Step 3 — Start the services

```bash
~/.mercury-farm/mercury up
```

The first run pulls the Docker image and can take several minutes. The command
prints `Mercury is running at https://<address>`; that is the address users
open.

In Docker Desktop, also turn on **Settings → General → Start Docker Desktop when you
sign in to your computer**. Mercury then comes back by itself after a restart of the
Mac. For Android devices, run `adb devices` after every restart; the Mac's ADB server
does not start by itself.

### Step 4 — Connect devices

- **Android:** follow [Android devices](./android-setup.md). In short: turn on
  USB debugging and accept the Mac's RSA key on the phone. Without iOS devices on
  this Mac, run `~/.mercury-farm/mercury appium` once if you want to run Appium
  tests. If it asks for Node.js, run the command that it prints, then try again.
  With iOS devices, `ios-auto` below installs Appium too.
- **iOS:** follow [iOS devices](./ios-setup.md). In short: trust the Mac, turn
  on Developer Mode, save the WebDriverAgent signing team and run
  `~/.mercury-farm/mercury ios-auto`.
- **TVs:** [Android TV](./android-setup.md#step-2--prepare-an-android-tv-optional),
  [Apple TV](./apple-tv.md), [Samsung TV](./smart-tv-tizen.md),
  [LG TV and Roku](./lg-roku.md).

### Step 5 — Verify

```bash
~/.mercury-farm/mercury status
```

All Docker services must be `Up`. On an iOS host the lines after the service
table read:

```text
iOS provider LaunchAgent: running
WDA signing team: ABCDE12345
Node.js (iOS provider, Appium): <version>
iOS 27+ touch input helper: installed
iOS simulator helper (idb_companion): not installed (simulators off)
Appium server: running (http://<MERCURY_DOMAIN>/appium)
Android Appium: ready (SDK <path>, Java <version>)
Mercury Mac ADB key: trusted for Appium (<fingerprint>)
```

With only Android devices, `iOS provider LaunchAgent: not installed` is normal.
Anything else is covered in [Troubleshooting](./troubleshooting.md).

### Step 6 — Open the UI and log in

Open `https://<MERCURY_DOMAIN>` (example: `https://192.168.1.100`). The
certificate is generated locally, so the browser warns until the computer
trusts it. Accept the warning, or remove it for good: run
`~/.mercury-farm/mercury cert` on the Mercury Mac and follow the commands it
prints (download `http://<MERCURY_DOMAIN>/mercury.crt` and trust it once per
computer).

Mercury starts with mock login: type any name and email. A new installation has
one admin account: the email `mercury@test.com` (name `Mercury`). Sign in with
that email to manage Mercury. Every other email signs in as a regular user until
an admin gives it the role under **Settings → Users → Grant admin**. To sign in
with your company directory instead, see [Sign-in methods](./authentication.md).

### Where things are

| Path | Content |
|---|---|
| `~/.mercury-farm/mercury` | The `mercury` command |
| `~/.mercury-farm/config/variables.env` | Settings (domain, ports, streaming); apply with `mercury up` and `mercury ios-auto` |
| `~/.mercury-farm/.ios-provider.env` | WebDriverAgent signing team (`mercury wda-signing`) |
| `~/.mercury-farm-runtime/` | Running iOS provider and its logs (recreated on every deploy) |
| `~/.mercury-farm/appium/` | Managed Appium server and `appium.log` |

### `mercury` commands

| Command | What it does |
|---|---|
| `up` | Start or refresh the Docker services |
| `down` | Stop the Docker services (data is kept) |
| `status` | Docker services, iOS provider, signing team, touch helper and Appium |
| `logs [service]` | Follow Docker service logs |
| `update` | Install the latest release ([Update](./update.md)) |
| `ios-auto` | Install or refresh the iOS provider, tunnel, touch helper and Appium |
| `ios` | Run the iOS provider in the foreground (debugging) |
| `ios-tunnel install\|status\|uninstall` | Manage the RemoteXPC tunnel for iOS 27+ and tvOS 27+ |
| `ios-tunnel pair-tv [NAME]` | Pair the tunnel with an [Apple TV](./apple-tv.md) |
| `samsung-tv ADDRESS` | Connect a [Samsung TV](./smart-tv-tizen.md) for as long as the command runs |
| `wda-signing [TEAM_ID [BUNDLE_ID]]` | List the Mac's signing teams, or save one |
| `appium [--uninstall]` | Install or repair the managed Appium server |
| `cert [FILE]` | Show how to make browsers trust Mercury's certificate |
| `auth [mock\|ldap]` | Show or change the sign-in method ([Sign-in methods](./authentication.md)) |
| `version` | Installed release and image |

---

## Türkçe

### Mercury nasıl çalışır

| Parça | Nerede çalışır | Başlatan |
|---|---|---|
| Web arayüzü, API, veritabanı ve **Android** provider | Mac'teki Docker Desktop | `mercury up` |
| **iOS** provider, RemoteXPC tüneli, Appium sunucusu | Doğrudan Mac'te (Xcode USB erişimi ister) | `mercury ios-auto` |

GitHub Release host dosyalarını getirir ve aynı sürümdeki
`ghcr.io/erdncyz/mercury-farm:vX.Y.Z` image'ını digest ile sabitler; iki parça
her zaman aynı sürümde çalışır. Repoyu clone etmezsiniz.

Tüm komutları **cihazların takılı olduğu Mac'te, Terminal'de**, oturum açmış
kullanıcıyla çalıştırın. Başlarına `sudo` yazmayın; yönetici yetkisi gereken
komutlar macOS şifrenizi kendileri sorar.

### Adım 1 — Gereksinimleri kur

`brew --version` hata verirse önce [Homebrew](https://brew.sh/)'u kurun, sonra:

```bash
brew install --cask docker
brew install --cask android-platform-tools
open -a Docker
```

Docker Desktop ilk açılışta koşullarını kabul etmenizi ister; giriş adımını
atlayabilirsiniz. Çalıştığını yazana kadar bekleyin.

Docker Desktop 4.97 ve üstünde **Settings → Advanced → Allow privileged port forwarding to external machines** ayarını açıp **Apply**'a basın.
Mercury'nin adresi 80 ve 443 portlarını kullanır; Docker bunları ağa yalnızca bu
ayarla açar. Kapalıysa `mercury up` bunu yazar.

**Yalnızca iOS host'ları:**

1. App Store'dan tam **Xcode**'u kurun. Command Line Tools tek başına
   WebDriverAgent'ı derleyemez. Xcode'u bir kez açın ve bileşenlerini kurmasına
   izin verin.
2. Xcode'u seçin ve lisansını kabul edin:

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   xcodebuild -runFirstLaunch
   ```

3. **Xcode → Settings → Apple Accounts** (eski sürümlerde **Accounts**) bölümüne
   WebDriverAgent'ı imzalayacak ekibin Apple ID'sini ekleyin; birkaç cihaz için
   ücretsiz Apple ID yeterlidir. Ekibi seçin ve henüz yoksa bir imzalama sertifikası
   oluşturun: **Manage Certificates → + → Apple Development**.
4. Host araçlarını kurun:

   ```bash
   brew install libimobiledevice
   ```

   Node.js kurmanız gerekmez: kurulum, Mercury'nin çalıştığı sürümü
   `~/.mercury-farm/node` altına kurar.

### Adım 2 — Mercury'yi kur

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash
```

Yalnızca Android (Node.js ve Xcode gerekmez):

```bash
curl -fsSL https://github.com/erdncyz/mercury-farm/releases/latest/download/install.sh | bash -s -- --android-only
```

Kurucu sürüm checksum'ını doğrular ve `~/.mercury-farm` altına kurar. Kurulum
sırasındaki npm deprecation uyarıları normaldir.

### Adım 3 — Servisleri başlat

```bash
~/.mercury-farm/mercury up
```

İlk çalıştırma Docker image'ını indirir ve birkaç dakika sürebilir. Komut
`Mercury is running at https://<adres>` satırını yazar; kullanıcıların açacağı
adres budur.

Docker Desktop'ta ayrıca **Settings → General → Start Docker Desktop when you sign in
to your computer** ayarını açın. Böylece Mac yeniden başladığında Mercury kendiliğinden
geri gelir. Android cihazlar için her yeniden başlatmadan sonra `adb devices`
çalıştırın; Mac'in ADB sunucusu kendiliğinden açılmaz.

### Adım 4 — Cihazları bağla

- **Android:** [Android cihazlar](./android-setup.md#türkçe) rehberini izleyin.
  Kısaca: USB hata ayıklamayı açın ve telefonda Mac'in RSA anahtarını kabul edin.
  Bu Mac'te iOS cihaz yoksa ve Appium testi çalıştıracaksanız bir kez
  `~/.mercury-farm/mercury appium` çalıştırın. Node.js isterse yazdırdığı komutu
  çalıştırıp yeniden deneyin. iOS cihaz varsa Appium'u aşağıdaki `ios-auto` da
  kurar.
- **iOS:** [iOS cihazlar](./ios-setup.md#türkçe) rehberini izleyin. Kısaca:
  Mac'e güvenin, Geliştirici Modu'nu açın, WebDriverAgent imzalama ekibini
  kaydedin ve `~/.mercury-farm/mercury ios-auto` çalıştırın.
- **TV'ler:** [Android TV](./android-setup.md#adım-2--android-tv-hazırla-isteğe-bağlı),
  [Apple TV](./apple-tv.md#türkçe), [Samsung TV](./smart-tv-tizen.md#türkçe),
  [LG TV ve Roku](./lg-roku.md#türkçe).

### Adım 5 — Doğrula

```bash
~/.mercury-farm/mercury status
```

Tüm Docker servisleri `Up` olmalıdır. iOS host'unda servis tablosundan sonraki
satırlar şöyledir:

```text
iOS provider LaunchAgent: running
WDA signing team: ABCDE12345
Node.js (iOS provider, Appium): <sürüm>
iOS 27+ touch input helper: installed
iOS simulator helper (idb_companion): not installed (simulators off)
Appium server: running (http://<MERCURY_DOMAIN>/appium)
Android Appium: ready (SDK <yol>, Java <sürüm>)
Mercury Mac ADB key: trusted for Appium (<parmak izi>)
```

Yalnızca Android cihazlarınız varsa `iOS provider LaunchAgent: not installed`
satırı normaldir. Başka bir sonuç için
[Sorun giderme](./troubleshooting.md#türkçe)'ye bakın.

### Adım 6 — Arayüzü aç ve giriş yap

`https://<MERCURY_DOMAIN>` adresini açın (örnek: `https://192.168.1.100`).
Sertifika yerel olarak üretildiği için bilgisayar ona güvenene kadar tarayıcı
uyarır. Uyarıyı kabul edin ya da kalıcı olarak kaldırın: Mercury Mac'inde
`~/.mercury-farm/mercury cert` çalıştırıp yazdırdığı komutları izleyin
(`http://<MERCURY_DOMAIN>/mercury.crt` dosyasını indirip her bilgisayarda bir
kez güvenilir olarak ekleyin).

Mercury ilk kurulumda mock giriş kullanır: herhangi bir ad ve e-posta yazın.
Yeni kurulumda tek bir admin hesabı vardır: e-postası `mercury@test.com` (adı
`Mercury`). Mercury'yi yönetmek için bu e-postayla giriş yapın. Diğer her e-posta
normal kullanıcı olarak girer; admin yetkisini bir admin
**Settings → Users → Grant admin** ile verir. Şirket diziniyle (LDAP) giriş için
[Giriş yöntemleri](./authentication.md#türkçe)'ne bakın.

### Dosyalar nerede

| Yol | İçerik |
|---|---|
| `~/.mercury-farm/mercury` | `mercury` komutu |
| `~/.mercury-farm/config/variables.env` | Ayarlar (domain, portlar, görüntü akışı); `mercury up` ve `mercury ios-auto` ile uygulanır |
| `~/.mercury-farm/.ios-provider.env` | WebDriverAgent imzalama ekibi (`mercury wda-signing`) |
| `~/.mercury-farm-runtime/` | Çalışan iOS provider ve logları (her deploy'da yeniden oluşturulur) |
| `~/.mercury-farm/appium/` | Yönetilen Appium sunucusu ve `appium.log` |

### `mercury` komutları

| Komut | Ne yapar |
|---|---|
| `up` | Docker servislerini başlatır veya yeniler |
| `down` | Docker servislerini durdurur (veriler korunur) |
| `status` | Docker servisleri, iOS provider, imzalama ekibi, dokunma yardımcısı ve Appium |
| `logs [servis]` | Docker servis loglarını izler |
| `update` | En son sürümü kurar ([Güncelleme](./update.md#türkçe)) |
| `ios-auto` | iOS provider, tünel, dokunma yardımcısı ve Appium'u kurar veya yeniler |
| `ios` | iOS provider'ı ön planda çalıştırır (hata ayıklama) |
| `ios-tunnel install\|status\|uninstall` | iOS 27+ ve tvOS 27+ için RemoteXPC tünelini yönetir |
| `ios-tunnel pair-tv [AD]` | Tüneli bir [Apple TV](./apple-tv.md#türkçe) ile eşleştirir |
| `samsung-tv ADRES` | Komut çalıştığı sürece bir [Samsung TV](./smart-tv-tizen.md#türkçe) bağlar |
| `wda-signing [TEAM_ID [BUNDLE_ID]]` | Mac'teki imzalama ekiplerini listeler veya birini kaydeder |
| `appium [--uninstall]` | Yönetilen Appium sunucusunu kurar veya onarır |
| `cert [DOSYA]` | Tarayıcıların Mercury sertifikasına nasıl güveneceğini gösterir |
| `auth [mock\|ldap]` | Giriş yöntemini gösterir veya değiştirir ([Giriş yöntemleri](./authentication.md#türkçe)) |
| `version` | Kurulu sürüm ve image |
