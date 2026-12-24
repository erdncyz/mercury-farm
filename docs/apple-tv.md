# Apple TV (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

An Apple TV needs no cable; Mercury reaches it over the network. As with iPhones,
the version decides how: **tvOS 27 and later** use the native screen and keys,
**older versions** WebDriverAgent. Mercury picks this itself.

| | tvOS 27 or later | Below tvOS 27 |
|---|---|---|
| Steps to do | 1, 2, 3, 5, 6, 7, 8 | 1, 2, 3, 4, 5, 6, 8 |
| Signing team | Only for Appium | Required |
| Pairing | In Xcode, and once for the tunnel | In Xcode |

> Tried with the tvOS simulator and a stand-in TV. The pairing, the tunnel and the
> native picture have not been tried on a real Apple TV yet.

First finish steps 1 and 2 of the [installation](../README.md#install-in-5-steps),
including Xcode. If Mercury is already installed, run `~/.mercury-farm/mercury update`.
The TV menus below have their English names.

### Step 1 — Prepare the TV

- Connect it to the same network as the Mac, with IPv6 on. Ethernet is best.
- Look up the version in **Settings → General → About**.
- Set **Settings → General → Sleep After** to **Never**. A sleeping TV drops out of
  Mercury.

### Step 2 — Pair the TV with Xcode

1. On the TV, open **Settings → Remotes and Devices → Remote App and Devices** and
   leave that screen open.
2. On the Mac, open **Xcode → Open Developer Tool → Device Hub**, click **+** and
   choose **Pair Nearby Device…** (older Xcode: **Window → Devices and
   Simulators**).
3. Select the TV and enter the code it shows.

### Step 3 — Check the pairing and note the TV's name

```bash
xcrun devicectl list devices
```

The Apple TV must be in the list.

### Step 4 — Set up signing (below tvOS 27, or for Appium)

Skip this step otherwise.

1. List your signing teams:

   ```bash
   ~/.mercury-farm/mercury wda-signing
   ```

   If it finds no certificate, create one
   ([iOS devices, step 3](./ios-setup.md#step-3--save-the-webdriveragent-signing-team))
   and run the command again. Then save your team; write its 10-character ID in
   place of `TEAM_ID`:

   ```bash
   ~/.mercury-farm/mercury wda-signing TEAM_ID
   ```

2. Register the TV with that team: in Xcode, open any project that signs
   automatically, choose the TV as its run destination and click **Register
   Device** under **Signing & Capabilities** if it appears. Or add the TV's UDID in
   the Apple developer portal.

### Step 5 — Tell Mercury which TV to use

Open the settings file:

```bash
open -e ~/.mercury-farm/config/variables.env
```

Change the `IOS_APPLE_TVS` line, or add it if it is missing, then save:

```bash
IOS_APPLE_TVS="Living Room"
```

A UDID works too. Separate several TVs with commas, or write `all` for every Apple
TV paired with this Mac.

### Step 6 — Start the iOS services with the new setting

```bash
~/.mercury-farm/mercury ios-auto
```

It asks for your macOS password when it has to install or update the tunnel. Below
tvOS 27 it also builds WebDriverAgent the first time; the TV shows **Preparing**
meanwhile.

### Step 7 — Pair the tunnel (tvOS 27 or later)

Do this once per TV, in addition to the pairing in Xcode.

1. Open **Settings → Remotes and Devices → Remote App and Devices** on the TV again.
2. Run the command and enter the code the TV shows **within 30 seconds**:

   ```bash
   ~/.mercury-farm/mercury ios-tunnel pair-tv
   ```

   If several TVs have that screen open, add the name: `pair-tv "Living Room"`.
3. Wait for `Its tunnel is open.`, then check that the TV is listed with
   `(Apple TV)`:

   ```bash
   ~/.mercury-farm/mercury ios-tunnel status
   ```

### Step 8 — Open the TV

On **Devices**, click **Use** on the Apple TV.

### Use the TV

| To do this | Use |
|---|---|
| Move, select, go back | The keys below the screen, or the arrow keys, Enter and Esc |
| Move or select with the mouse | Click near an edge of the picture to move that way, in the middle to select |
| Long press | Hold the key or the click |
| Type | Select a text field, press **OK**, type once the TV shows its keyboard, confirm with Enter |

**OK** in the TV's keyboard types the letter that has the focus. From tvOS 27 on,
text is sent as key presses in the keyboard language of the TV. Mercury knows the US
and the Turkish Q layout and refuses text with characters the layout lacks.

Apps are installed from an `.ipa` built for tvOS and signed for that TV. Appium
sessions use `platformName: "tvOS"`; they have not been tried yet. Volume and power
(a real remote sends them to the television), device logs and reading the clipboard
are not available.

### If something does not work

| You see | Do this |
|---|---|
| The TV is not on **Devices** | Wake it, compare its name with `IOS_APPLE_TVS`, repeat step 3. After a tvOS update, pair it in Xcode again. |
| No picture on tvOS 27 or later, **This device has no tunnel to its provider** | Run `ios-tunnel status`. If the TV is missing there, wake it; if it does not come back, repeat step 7. Log: `/Library/Logs/mercury-ios-tunnel.log` |
| `No Apple TV in pairing mode` | Leave the screen from step 7 open; the TV and the Mac must be on the same network. |
| Below tvOS 27 the TV does not get past **Preparing**, or its card asks for a signing team or to register the device | Repeat step 4. |
| Wrong letters on tvOS 27 or later | Set `IOS_APPLE_TV_KEYBOARD` to `us` or `tr` in the file from step 5, then repeat step 6. |

> **Security:** WebDriverAgent (below tvOS 27, and while Appium uses the TV) answers
> everyone on the TV's network without a password, on its ports 8100 and 9100.
> Use a trusted network only.

---

## Türkçe

Apple TV için kablo gerekmez; Mercury ona ağ üzerinden ulaşır. iPhone'lardaki gibi
yolu sürüm belirler: **tvOS 27 ve üstü** yerel ekranı ve tuşları, **eski sürümler**
WebDriverAgent'ı kullanır. Mercury bunu kendisi seçer.

| | tvOS 27 ve üstü | tvOS 27 altı |
|---|---|---|
| Yapılacak adımlar | 1, 2, 3, 5, 6, 7, 8 | 1, 2, 3, 4, 5, 6, 8 |
| İmzalama ekibi | Yalnızca Appium için | Zorunlu |
| Eşleştirme | Xcode'da ve tünel için bir kez | Xcode'da |

> tvOS simülatörü ve taklit bir TV ile denendi. Eşleştirme, tünel ve yerel görüntü
> henüz gerçek bir Apple TV'de denenmedi.

Önce Xcode dahil [kurulumun](../README.md#5-adımda-kurulum) 1. ve 2. adımlarını
tamamlayın. Mercury zaten kuruluysa `~/.mercury-farm/mercury update` çalıştırın.
Aşağıdaki TV menüleri İngilizce adlarıyla yazılmıştır.

### Adım 1 — TV'yi hazırla

- Mac ile aynı ağa bağlayın, IPv6 açık olsun. En iyisi Ethernet'tir.
- Sürümüne **Settings → General → About** ekranından bakın.
- **Settings → General → Sleep After** ayarını **Never** yapın. Uyuyan TV
  Mercury'den düşer.

### Adım 2 — TV'yi Xcode ile eşleştir

1. TV'de **Settings → Remotes and Devices → Remote App and Devices** ekranını açıp
   açık bırakın.
2. Mac'te **Xcode → Open Developer Tool → Device Hub**'ı açın, **+**'ya tıklayıp
   **Pair Nearby Device…**'ı seçin (eski Xcode: **Window → Devices and
   Simulators**).
3. TV'yi seçin ve gösterdiği kodu girin.

### Adım 3 — Eşleştirmeyi kontrol et ve TV'nin adını not al

```bash
xcrun devicectl list devices
```

Apple TV listede olmalıdır.

### Adım 4 — İmzalamayı ayarla (tvOS 27 altı veya Appium için)

Diğer durumlarda bu adımı atlayın.

1. İmzalama ekiplerinizi listeleyin:

   ```bash
   ~/.mercury-farm/mercury wda-signing
   ```

   Sertifika bulamazsa bir tane oluşturun
   ([iOS cihazlar, 3. adım](./ios-setup.md#adım-3--webdriveragent-imzalama-ekibini-kaydet))
   ve komutu yeniden çalıştırın. Sonra kendi ekibinizi kaydedin; `TEAM_ID` yerine
   10 karakterlik ID'sini yazın:

   ```bash
   ~/.mercury-farm/mercury wda-signing TEAM_ID
   ```

2. TV'yi bu ekibe kaydedin: Xcode'da otomatik imzalanan herhangi bir projeyi açın,
   çalıştırma hedefi olarak TV'yi seçin ve **Signing & Capabilities** altında
   **Register Device** çıkarsa tıklayın. Ya da TV'nin UDID'sini Apple geliştirici
   portalına ekleyin.

### Adım 5 — Mercury'ye hangi TV'yi kullanacağını söyle

Ayar dosyasını açın:

```bash
open -e ~/.mercury-farm/config/variables.env
```

`IOS_APPLE_TVS` satırını değiştirin, yoksa ekleyin ve kaydedin:

```bash
IOS_APPLE_TVS="Living Room"
```

UDID de yazabilirsiniz. Birden fazla TV'yi virgülle ayırın ya da bu Mac ile eşleşmiş
tüm Apple TV'ler için `all` yazın.

### Adım 6 — iOS servislerini yeni ayarla başlat

```bash
~/.mercury-farm/mercury ios-auto
```

Tüneli kurması veya güncellemesi gerekirse macOS şifrenizi sorar. tvOS 27'nin
altında ilk seferde WebDriverAgent'ı da derler; TV bu sırada **Preparing**
(*Hazırlanıyor*) görünür.

### Adım 7 — Tüneli eşleştir (tvOS 27 ve üstü)

Her TV için bir kez, Xcode'daki eşleştirmeye ek olarak yapın.

1. TV'de **Settings → Remotes and Devices → Remote App and Devices** ekranını
   yeniden açın.
2. Komutu çalıştırın ve TV'nin gösterdiği kodu **30 saniye içinde** girin:

   ```bash
   ~/.mercury-farm/mercury ios-tunnel pair-tv
   ```

   Bu ekran birden fazla TV'de açıksa adını ekleyin: `pair-tv "Living Room"`.
3. `Its tunnel is open.` yazısını bekleyin, sonra TV'nin `(Apple TV)` ile
   listelendiğini kontrol edin:

   ```bash
   ~/.mercury-farm/mercury ios-tunnel status
   ```

### Adım 8 — TV'yi aç

**Devices** sayfasında Apple TV'nin **Use** düğmesine tıklayın.

### TV'yi kullanma

| Yapmak istediğiniz | Nasıl |
|---|---|
| Gezinme, seçme, geri dönme | Ekranın altındaki tuşlar ya da ok tuşları, Enter ve Esc |
| Fareyle gezinme veya seçme | O yöne gitmek için görüntünün kenarına, seçmek için ortasına tıklayın |
| Uzun basma | Tuşu veya tıklamayı basılı tutun |
| Yazma | Metin alanına gelip **OK**'e basın, TV klavyesini gösterince yazın, Enter ile onaylayın |

TV'nin klavyesinde **OK**, o an seçili olan harfi yazar. tvOS 27 ve üstünde metin,
TV'nin klavye dilinde tuş tuş gönderilir. Mercury ABD ve Türkçe Q düzenlerini bilir,
düzende olmayan karakter içeren metni yazmaz.

Uygulamalar, tvOS için derlenmiş ve o TV için imzalanmış `.ipa` ile kurulur. Appium
oturumları `platformName: "tvOS"` kullanır; bunlar henüz denenmedi. Ses ve güç
(gerçek kumanda bunları televizyona gönderir), cihaz logları ve panoyu okuma
kullanılamaz.

### Bir şey çalışmıyorsa

| Gördüğünüz | Yapılacak |
|---|---|
| TV **Devices** sayfasında yok | TV'yi uyandırın, adını `IOS_APPLE_TVS` ile karşılaştırın, 3. adımı tekrarlayın. tvOS güncellemesinden sonra Xcode'da yeniden eşleştirin. |
| tvOS 27 ve üstünde görüntü yok, **This device has no tunnel to its provider** (*Bu cihazın sağlayıcısıyla arasında tünel yok*) | `ios-tunnel status` çalıştırın. TV orada yoksa uyandırın; geri gelmezse 7. adımı tekrarlayın. Log: `/Library/Logs/mercury-ios-tunnel.log` |
| `No Apple TV in pairing mode` | 7. adımdaki ekranı açık bırakın; TV ve Mac aynı ağda olmalıdır. |
| tvOS 27'nin altında TV **Preparing** (*Hazırlanıyor*) durumundan çıkmıyor ya da kartı imzalama ekibini veya cihazın kaydedilmesini istiyor | 4. adımı tekrarlayın. |
| tvOS 27 ve üstünde yanlış harfler | 5. adımdaki dosyada `IOS_APPLE_TV_KEYBOARD` ayarını `us` veya `tr` yapın, sonra 6. adımı tekrarlayın. |

> **Güvenlik:** WebDriverAgent (tvOS 27'nin altında ve Appium TV'yi kullanırken)
> TV'nin 8100 ve 9100 portlarında, ağındaki herkese parolasız yanıt verir.
> Yalnızca güvenilir bir ağda kullanın.
