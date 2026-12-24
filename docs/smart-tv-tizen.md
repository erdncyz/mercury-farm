# Samsung TV (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

Mercury opens, inspects and installs apps on a Samsung (Tizen) TV over the network.
A Samsung TV shares no live picture and takes no remote keys. The control page shows
the open app from the inside instead: its HTML, its files and its console.

| Works | Does not |
|---|---|
| Listing, opening and closing apps | Live picture, screenshots |
| HTML, files and console of an open web app | Remote keys, typing |
| Installing a signed `.wgt` or `.tpk` and removing it again | Restarting the TV, its system logs |
| Debugging from your own computer with `sdb connect` | Appium |

> Tried with a stand-in TV only, not on a real Samsung TV yet.

First finish steps 1 and 2 of the [installation](../README.md#install-in-5-steps)
(not with `--android-only`). If Mercury is already installed, run
`~/.mercury-farm/mercury update`. The TV menus below have their English names.

### Step 1 — Turn on the TV's developer mode

1. Connect the TV to the same network as the Mac and note its IP address.
2. On the TV, open **Apps → App Settings** and enter `12345` with the remote.
3. Turn **Developer mode** on, enter the **IP address of the Mac** and press **OK**.
4. Restart the TV: hold the power button of the remote until it goes off and comes
   back on. The **Apps** screen then says **Develop Mode** at the top.

The TV lets in only the computer with that address. If the Mac's address changes,
repeat this step; a fixed address in your router avoids that. Samsung's own page:
[TV Device](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html).

### Step 2 — Install Samsung's sdb tool on the Mac

1. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html).
   Mercury looks for it in `~/tizen-studio`.
2. A Mac with Apple silicon also needs Rosetta:

   ```bash
   softwareupdate --install-rosetta
   ```

3. Check that this prints a version:

   ```bash
   ~/tizen-studio/tools/sdb version
   ```

### Step 3 — Connect the TV to Mercury

Close Tizen Studio's Device Manager first; the TV takes only one connection. Then run
this with your TV's address and leave the window open:

```bash
~/.mercury-farm/mercury samsung-tv 192.168.1.60
```

If the TV asks whether to allow the connection, accept it there. The TV is ready once
`Started` appears.

The TV stays in Mercury for as long as this command runs. Switched off, it leaves
**Devices** after about a minute; switched on again, it comes back by itself. Ctrl-C
ends the command; after `mercury update`, end it and run it again. For a second TV,
run it with that address in another window.

### Step 4 — Open the TV

On **Devices**, click **Use** on the Samsung TV.

### Use the TV

| To do this | Use |
|---|---|
| Open an app | Click it in the list. An app that is already running starts again |
| See its page and its files | **DOM** and **Assets** below it |
| See its messages, run JavaScript in it | **Console** (TVs from 2018 on) |
| Close it | **Back to applications** |
| Install an app | **Dashboard → Install app** |
| Debug from your own computer | The command in **Dashboard → Remote debug** |

The TV installs only apps signed with a Samsung certificate that lists its device ID
(DUID): [Creating Certificates](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html).
Such apps can also be inspected; apps from Samsung's store usually cannot.

### If something does not work

| You see | Do this |
|---|---|
| `Samsung's sdb tool was not found` | Repeat step 2. If Tizen Studio is in another folder, write `TIZEN_HOME=/that/folder` in front of the command in step 3. |
| `Its developer mode is off` | Repeat step 1. |
| `lets in only the computer …` | The Mac has another address now. Repeat step 1 with it. |
| `The TV does not answer` | Switch the TV on, compare its address, put it in the Mac's network. |
| `The TV does not let sdb in` | Accept the question on the TV, close Tizen Studio on every computer, restart the TV. |
| **The TV refused the app's signature** | Sign the app with a certificate that contains this TV's DUID. |

> **Security:** while the command runs, port 28701 of the Mac (28704 for a second TV)
> gives everyone on the network access to the TV with `sdb`. Use a trusted network only.

---

## Türkçe

Mercury, Samsung (Tizen) TV'deki uygulamaları ağ üzerinden açar, inceler ve yükler.
Samsung TV canlı görüntü paylaşmaz, kumanda tuşu da almaz. Kontrol sayfası bunun yerine
açık uygulamanın içini gösterir: HTML'ini, dosyalarını ve konsolunu.

| Çalışan | Olmayan |
|---|---|
| Uygulamaları listeleme, açma ve kapatma | Canlı görüntü, ekran görüntüsü |
| Açık web uygulamasının HTML'i, dosyaları ve konsolu | Kumanda tuşları, yazma |
| İmzalı `.wgt` veya `.tpk` yükleme ve geri kaldırma | TV'yi yeniden başlatma, sistem logları |
| Kendi bilgisayarınızdan `sdb connect` ile hata ayıklama | Appium |

> Yalnızca taklit bir TV ile denendi, henüz gerçek bir Samsung TV'de denenmedi.

Önce [kurulumun](../README.md#5-adımda-kurulum) 1. ve 2. adımlarını tamamlayın
(`--android-only` ile değil). Mercury zaten kuruluysa `~/.mercury-farm/mercury update`
çalıştırın. Aşağıdaki TV menüleri İngilizce adlarıyla yazılmıştır.

### Adım 1 — TV'nin geliştirici modunu aç

1. TV'yi Mac ile aynı ağa bağlayın ve IP adresini not alın.
2. TV'de **Apps → App Settings** ekranını açın ve kumandayla `12345` yazın.
3. **Developer mode**'u açın, **Mac'in IP adresini** girin ve **OK**'e basın.
4. TV'yi yeniden başlatın: TV kapanıp açılana kadar kumandanın güç tuşunu basılı
   tutun. Ardından **Apps** ekranının üstünde **Develop Mode** yazar.

TV yalnızca o adresteki bilgisayarı kabul eder. Mac'in adresi değişirse bu adımı
tekrarlayın; modemden sabit adres vermek bunu önler. Samsung'un kendi sayfası:
[TV Device](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html).

### Adım 2 — Samsung'un sdb aracını Mac'e kur

1. [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html)'yu
   kurun. Mercury onu `~/tizen-studio` klasöründe arar.
2. Apple silicon işlemcili Mac'te Rosetta da gerekir:

   ```bash
   softwareupdate --install-rosetta
   ```

3. Bunun bir sürüm yazdığını kontrol edin:

   ```bash
   ~/tizen-studio/tools/sdb version
   ```

### Adım 3 — TV'yi Mercury'ye bağla

Önce Tizen Studio'nun Device Manager'ını kapatın; TV tek bağlantı kabul eder. Sonra
şunu TV'nizin adresiyle çalıştırın ve pencereyi açık bırakın:

```bash
~/.mercury-farm/mercury samsung-tv 192.168.1.60
```

TV bağlantıya izin verilsin mi diye sorarsa TV'de kabul edin. `Started` yazısı çıkınca
TV hazırdır.

TV, bu komut çalıştığı sürece Mercury'de kalır. Kapatılınca yaklaşık bir dakika içinde
**Devices** sayfasından çıkar, yeniden açılınca kendiliğinden geri gelir. Ctrl-C komutu
bitirir; `mercury update` sonrasında bitirip yeniden çalıştırın. İkinci bir TV için
komutu onun adresiyle başka bir pencerede çalıştırın.

### Adım 4 — TV'yi aç

**Devices** sayfasında Samsung TV'nin **Use** düğmesine tıklayın.

### TV'yi kullanma

| Yapmak istediğiniz | Nasıl |
|---|---|
| Uygulama açma | Listede tıklayın. Zaten çalışan uygulama yeniden başlar |
| Sayfasını ve dosyalarını görme | Altındaki **DOM** ve **Assets** |
| Mesajlarını görme, içinde JavaScript çalıştırma | **Console** (2018 ve sonrası TV'ler) |
| Kapatma | **Back to applications** |
| Uygulama yükleme | **Dashboard → Install app** |
| Kendi bilgisayarınızdan hata ayıklama | **Dashboard → Remote debug** altındaki komut |

TV yalnızca, cihaz kimliğini (DUID) içeren bir Samsung sertifikasıyla imzalanmış
uygulamaları yükler: [Creating Certificates](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html).
Bu uygulamalar incelenebilir de; Samsung mağazasından gelenler genellikle incelenemez.

### Bir şey çalışmıyorsa

| Gördüğünüz | Yapılacak |
|---|---|
| `Samsung's sdb tool was not found` | 2. adımı tekrarlayın. Tizen Studio başka bir klasördeyse 3. adımdaki komutun başına `TIZEN_HOME=/o/klasör` yazın. |
| `Its developer mode is off` | 1. adımı tekrarlayın. |
| `lets in only the computer …` | Mac'in adresi değişmiş. 1. adımı yeni adresle tekrarlayın. |
| `The TV does not answer` | TV'yi açın, adresini karşılaştırın, Mac ile aynı ağa bağlayın. |
| `The TV does not let sdb in` | TV'deki soruyu kabul edin, her bilgisayarda Tizen Studio'yu kapatın, TV'yi yeniden başlatın. |
| **The TV refused the app's signature** (*TV, uygulamanın imzasını kabul etmedi*) | Uygulamayı bu TV'nin DUID'sini içeren bir sertifikayla imzalayın. |

> **Güvenlik:** Komut çalışırken Mac'in 28701 portu (ikinci TV için 28704) ağdaki
> herkese `sdb` ile TV'ye erişim verir. Yalnızca güvenilir bir ağda kullanın.
