# LG TV and Roku (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

Mercury reaches LG TVs (webOS) and Roku players, sticks and TVs over the network; no
cable is needed. It shows their picture and controls them with the keys of the remote.

| | LG TV | Roku |
|---|---|---|
| Remote keys, typing | Yes | Yes |
| Picture | Everything on the TV, about 2 pictures a second | Only the app you installed from Mercury, about 1 a second |
| Opening and closing apps | Yes | Yes |
| Installing an app | `.ipk`, with LG's Developer Mode | `.zip`, with Roku's developer mode |
| Log of that app | No | Yes |
| Restarting the device | No | From Roku OS 15.0.4 on, with its developer mode |
| Appium, remote debugging | No | No |

> Tried with stand-in TVs only, not on a real LG TV or Roku yet.

First finish steps 1 and 2 of the [installation](../README.md#install-in-5-steps). If
Mercury is already installed, run `~/.mercury-farm/mercury update`. The TV menus below
have their English names.

### Step 1 — Prepare the TV

Connect it to the same network as the Mac, note its IP address and give it a fixed one
in your router. Turn off its automatic power-off: a TV that is off drops out of
Mercury.

**LG TV:** the remote and the picture need nothing else. To install apps as well:

1. Install LG's **Developer Mode** app on the TV and sign in with an LG developer
   account, as in [LG's guide](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).
2. In that app, turn on **Dev Mode Status**. The TV restarts.
3. Open the app again, turn on **Key Server** and note the **passphrase** at the bottom
   left. Upper and lower case matter.

**Roku:**

1. Open **Settings → System → Advanced system settings → Control by mobile apps →
   Network access** and choose **Enabled**, on older software **Default**.
2. To install an app and see its picture, turn on developer mode: on the remote press
   **Home** three times, **Up** twice, then **Right, Left, Right, Left, Right**. Choose
   **Enable installer and restart** and set a password of letters and digits. Roku's own
   page: [Activating developer mode](https://developer.roku.com/dev/docs/developer-setup).

### Step 2 — Tell Mercury the address

Open the settings file:

```bash
open -e ~/.mercury-farm/config/variables.env
```

Change these lines, or add them if they are missing, then save:

```bash
MERCURY_LG_TVS=192.168.1.60=A1B2C3
MERCURY_ROKUS=192.168.1.70=password1
```

The part after the address is the passphrase of the LG TV or the developer password of
the Roku. Leave it out, with its `=`, if you did not set one up. Separate several TVs
with commas.

### Step 3 — Start Mercury with the new setting

```bash
~/.mercury-farm/mercury up
```

### Step 4 — Accept Mercury on the LG TV

The LG TV asks whether to allow the connection. Accept it with the TV's own remote; once
is enough. Until then the TV says **Accept Mercury on the TV** on **Devices**. If nobody
answers, Mercury asks again after a minute, then less and less often.

### Step 5 — Open the TV

On **Devices**, click **Use** on the TV.

### Use the TV

| To do this | Use |
|---|---|
| Move, select, go back | The keys below the screen, or the arrow keys, Enter and Esc |
| Move or select with the mouse | Click near an edge of the picture to move that way, in the middle to select |
| Type | Select a text field, press **OK**, then type and confirm with Enter |
| Rewind, mute, settings, the `*` key of a Roku | **Dashboard → Device keys** |
| Open or close an app | **Dashboard → Apps** |
| Open a web page on an LG TV | The link field under **Apps** |
| Open content in a Roku app | The same field, with the app's id: `dev?contentId=1234&mediaType=movie`. The app you installed from Mercury has the id `dev` |
| Install an app | **Dashboard → Install app** |
| See the log of your Roku app | **Logs** |

- A Roku holds one app installed this way; the next one takes its place.
- LG's Developer Mode is limited in time. When it ends, the TV removes the apps
  installed with it. **EXTEND** in the Developer Mode app prolongs it.
- Protected video can stay black in the picture.
- Some LG TVs stay on the network in standby. Any key then switches them on.

### If something does not work

The provider's log says why a TV is not on **Devices**:

```bash
~/.mercury-farm/mercury logs mercury-provider
```

| You see | Do this |
|---|---|
| Log: `It does not answer` | Switch the TV on, compare its address and put it in the Mac's network. LG TV: turn on **LG Connect Apps** in its network settings. Mac: if **Docker** is listed in **System Settings → Privacy & Security → Local Network**, turn it on. |
| Log: `Mercury was refused on the TV` | Switch the TV off and on, then accept the question. |
| **This Roku takes no commands** | Set **Network access** as in step 1, then open the Roku again. |
| **This TV shares no picture** on a Roku | The line below it says what is missing: developer mode (step 1) or its password (step 2). |
| **This TV shares no picture** on an LG TV | This TV does not let Mercury take pictures. The remote works all the same. |
| Installing on an LG TV fails with a text about **Key Server**, the passphrase or **Developer Mode** | Open the Developer Mode app, turn on **Key Server** and compare the passphrase with step 2. After a change, repeat step 3. |

> **Security:** a Roku takes commands from everyone on its network, not only from
> Mercury. Use a trusted network only.

---

## Türkçe

Mercury, LG TV'lere (webOS) ve Roku oynatıcı, stick ve TV'lere ağ üzerinden ulaşır;
kablo gerekmez. Görüntülerini gösterir, onları kumanda tuşlarıyla kontrol eder.

| | LG TV | Roku |
|---|---|---|
| Kumanda tuşları, yazma | Var | Var |
| Görüntü | TV'deki her şey, saniyede yaklaşık 2 kare | Yalnızca Mercury'den yüklediğiniz uygulama, saniyede yaklaşık 1 kare |
| Uygulama açma ve kapatma | Var | Var |
| Uygulama yükleme | `.ipk`, LG'nin Developer Mode'u ile | `.zip`, Roku'nun geliştirici modu ile |
| O uygulamanın logu | Yok | Var |
| Cihazı yeniden başlatma | Yok | Roku OS 15.0.4 ve üstünde, geliştirici modu ile |
| Appium, uzaktan hata ayıklama | Yok | Yok |

> Yalnızca taklit TV'lerle denendi, henüz gerçek bir LG TV veya Roku'da denenmedi.

Önce [kurulumun](../README.md#5-adımda-kurulum) 1. ve 2. adımlarını tamamlayın. Mercury
zaten kuruluysa `~/.mercury-farm/mercury update` çalıştırın. Aşağıdaki TV menüleri
İngilizce adlarıyla yazılmıştır.

### Adım 1 — TV'yi hazırla

Mac ile aynı ağa bağlayın, IP adresini not alın ve modemden sabit adres verin.
Otomatik kapanmasını kapatın: kapanan TV Mercury'den düşer.

**LG TV:** Kumanda ve görüntü için başka bir şey gerekmez. Uygulama da yükleyecekseniz:

1. TV'ye LG'nin **Developer Mode** uygulamasını kurun ve bir LG geliştirici hesabıyla
   giriş yapın: [LG'nin rehberi](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).
2. Bu uygulamada **Dev Mode Status**'u açın. TV yeniden başlar.
3. Uygulamayı yeniden açın, **Key Server**'ı açın ve sol alttaki **passphrase**'i not
   alın. Büyük ve küçük harfler önemlidir.

**Roku:**

1. **Settings → System → Advanced system settings → Control by mobile apps → Network
   access** ekranında **Enabled**'ı, eski yazılımda **Default**'u seçin.
2. Uygulama yüklemek ve görüntüsünü görmek için geliştirici modunu açın: kumandada üç
   kez **Home**, iki kez **Up**, sonra **Right, Left, Right, Left, Right** tuşlarına
   basın. **Enable installer and restart**'ı seçin ve harf ile rakamlardan oluşan bir
   parola belirleyin. Roku'nun kendi sayfası:
   [Activating developer mode](https://developer.roku.com/dev/docs/developer-setup).

### Adım 2 — Mercury'ye adresi söyle

Ayar dosyasını açın:

```bash
open -e ~/.mercury-farm/config/variables.env
```

Şu satırları değiştirin, yoksa ekleyin ve kaydedin:

```bash
MERCURY_LG_TVS=192.168.1.60=A1B2C3
MERCURY_ROKUS=192.168.1.70=password1
```

Adresten sonraki kısım LG TV'nin passphrase'i ya da Roku'nun geliştirici parolasıdır.
Bunları ayarlamadıysanız `=` ile birlikte silin. Birden fazla TV'yi virgülle ayırın.

### Adım 3 — Mercury'yi yeni ayarla başlat

```bash
~/.mercury-farm/mercury up
```

### Adım 4 — LG TV'de Mercury'yi kabul et

LG TV bağlantıya izin verilsin mi diye sorar. TV'nin kendi kumandasıyla kabul edin; bir
kez yeterlidir. O zamana kadar **Devices** sayfasında TV'nin üzerinde **Accept Mercury
on the TV** (*TV'de Mercury'ye izin verin*) yazar. Kimse cevap vermezse Mercury bir
dakika sonra, ardından giderek seyrekleşen aralıklarla yeniden sorar.

### Adım 5 — TV'yi aç

**Devices** sayfasında TV'nin **Use** düğmesine tıklayın.

### TV'yi kullanma

| Yapmak istediğiniz | Nasıl |
|---|---|
| Gezinme, seçme, geri dönme | Ekranın altındaki tuşlar ya da ok tuşları, Enter ve Esc |
| Fareyle gezinme veya seçme | O yöne gitmek için görüntünün kenarına, seçmek için ortasına tıklayın |
| Yazma | Metin alanına gelip **OK**'e basın, yazın ve Enter ile onaylayın |
| Geri sarma, sessize alma, ayarlar, Roku'nun `*` tuşu | **Dashboard → Device keys** |
| Uygulama açma veya kapatma | **Dashboard → Apps** |
| LG TV'de web sayfası açma | **Apps** altındaki bağlantı alanı |
| Roku uygulamasında içerik açma | Aynı alana uygulamanın kimliğiyle: `dev?contentId=1234&mediaType=movie`. Mercury'den yüklediğiniz uygulamanın kimliği `dev`'dir |
| Uygulama yükleme | **Dashboard → Install app** |
| Roku uygulamanızın logunu görme | **Logs** |

- Roku bu yolla yüklenen tek bir uygulama tutar; sonraki onun yerine geçer.
- LG'nin Developer Mode'u süreyle sınırlıdır. Süre bitince TV, bu modla yüklenen
  uygulamaları kaldırır. Developer Mode uygulamasındaki **EXTEND** süreyi uzatır.
- Korumalı video görüntüde siyah kalabilir.
- Bazı LG TV'ler bekleme modunda ağda kalır. O zaman herhangi bir tuş TV'yi açar.

### Bir şey çalışmıyorsa

Bir TV'nin neden **Devices** sayfasında olmadığı provider'ın logunda yazar:

```bash
~/.mercury-farm/mercury logs mercury-provider
```

| Gördüğünüz | Yapılacak |
|---|---|
| Log: `It does not answer` | TV'yi açın, adresini karşılaştırın, Mac ile aynı ağa bağlayın. LG TV: ağ ayarlarında **LG Connect Apps**'i açın. Mac: **Sistem Ayarları → Gizlilik ve Güvenlik → Yerel Ağ** listesinde **Docker** varsa açın. |
| Log: `Mercury was refused on the TV` | TV'yi kapatıp açın, sonra soruyu kabul edin. |
| **This Roku takes no commands** (*Bu Roku komut kabul etmiyor*) | **Network access** ayarını 1. adımdaki gibi yapın, sonra Roku'yu yeniden açın. |
| Roku'da **This TV shares no picture** (*Bu TV görüntü paylaşmıyor*) | Eksik olan altındaki satırda yazar: geliştirici modu (1. adım) ya da parolası (2. adım). |
| LG TV'de **This TV shares no picture** (*Bu TV görüntü paylaşmıyor*) | Bu TV, Mercury'nin görüntü almasına izin vermiyor. Kumanda yine de çalışır. |
| LG TV'ye yükleme **Key Server**, passphrase ya da **Developer Mode** ile ilgili bir yazıyla başarısız oluyor | Developer Mode uygulamasını açın, **Key Server**'ı açın ve passphrase'i 2. adımla karşılaştırın. Değiştirdiyseniz 3. adımı tekrarlayın. |

> **Güvenlik:** Roku yalnızca Mercury'den değil, ağındaki herkesten komut alır.
> Yalnızca güvenilir bir ağda kullanın.
