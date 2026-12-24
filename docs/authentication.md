# Sign-in methods

[English](#english) · [Türkçe](#türkçe) · [Documentation](./index.md)

---

## English

Mercury has three sign-in methods. You choose `mock` or `ldap` with the
`mercury auth` command on the Mercury Mac. `saml2` is set by hand, see
[SAML single sign-on](#saml-single-sign-on).

| Method | Who can sign in | When to use it |
|---|---|---|
| `mock` (default) | Anyone who can open Mercury, with any name and email | A lab on a trusted network, trials |
| `ldap` | People in your company directory (Active Directory, OpenLDAP), with their own username and password | Shared labs, when you need to know who used a device |
| `saml2` | People with an account at your identity provider (Entra ID, Google Workspace, Okta, Keycloak, AD FS), on its own sign-in page | Companies that already use single sign-on |

### Step 1 — See the current method

```bash
~/.mercury-farm/mercury auth
```

### Step 2 — Collect the directory details

Ask your directory administrator for:

| Detail | Example | Notes |
|---|---|---|
| Server URL | `ldap://dc.example.com:389` or `ldaps://dc.example.com:636` | The Mercury Mac must reach it |
| Company CA certificate | `company-ca.pem` | Only for `ldaps://` servers whose certificate your company issued |
| Service account | `cn=mercury,ou=Service,dc=example,dc=com` or, on Active Directory, `EXAMPLE\mercury` | Read-only account that searches users. Leave empty if the directory allows anonymous search |
| Service account password | | Asked hidden, never printed |
| Where users are | `ou=People,dc=example,dc=com` | |
| Username attribute | `sAMAccountName` (Active Directory) or `uid` (OpenLDAP) | What people type as their username |
| Admins | A group such as `QA-Admins`, or usernames | See [Who is an admin](#who-is-an-admin) |

Each user needs an email address in the directory (`mail`, `email` or
`userPrincipalName`). Mercury identifies people by email.

### Step 3 — Switch to LDAP

```bash
~/.mercury-farm/mercury auth ldap
```

The command asks for each detail, then restarts the sign-in and web services.
To set everything in one line (the password is still asked hidden):

```bash
~/.mercury-farm/mercury auth ldap --url ldaps://dc.example.com:636 --ca-file ~/Downloads/company-ca.pem --bind-dn "cn=mercury,ou=Service,dc=example,dc=com" --bind-password --search-dn "dc=example,dc=com" --search-field sAMAccountName --search-filter "(objectClass=user)" --admin-group QA-Admins --admin-user jdoe
```

The CA file is stored in `variables.env`, so you can delete the downloaded copy
afterwards.

Other options:

| Option | Default | What it does |
|---|---|---|
| `--username-field FIELD` | `cn` | Attribute shown as the person's name in Mercury |
| `--search-filter FILTER` | none | Lets only some people in, e.g. `(memberOf=cn=qa,ou=Groups,dc=example,dc=com)` |
| `--timeout MS` | `1000` | How long to wait for the directory |

In scripts, give the password in `MERCURY_LDAP_BIND_PASSWORD` instead of
`--bind-password`.

### Who is an admin

With the default sign-in, the only admin of a new installation is the user who
signs in with the email `mercury@test.com`. An admin makes other users admins
under **Settings → Users** with **Grant admin**.

With LDAP and without an admin setting, every user signs in as a regular user and
nobody can open the admin pages. Choose at least one:

| Option | How it works | Best for |
|---|---|---|
| `--admin-group QA-Admins` | Members of this directory group (its `cn`) become admins when they sign in | Teams that manage access in the directory |
| `--admin-user jdoe,jane@example.com` | These usernames or emails become admins when they sign in | The first admin, small labs |
| **Settings → Users → Grant admin** in Mercury | An admin gives the role to someone who already signed in once | Day-to-day changes |

- Mercury only **adds** admin from the directory. An admin given in Mercury
  stays an admin even if the directory does not list them.
- To take admin away from someone in the directory group or the admin list,
  remove them there first, then use **Revoke admin** in Mercury. While the
  directory still names them, Mercury gives the role back at their next sign-in.

### Step 4 — Check

Open `https://<MERCURY_DOMAIN>`. The sign-in page now asks for a username and
password. If sign-in fails, read the sign-in service log:

```bash
~/.mercury-farm/mercury logs mercury-auth
```

| Log message | Fix |
|---|---|
| `unable to verify the first certificate` or `self-signed certificate in certificate chain` | Add the company CA: `mercury auth ldap --ca-file FILE` |
| `getaddrinfo ENOTFOUND` | Docker cannot resolve the server name. Check that the Mac is on the company network or VPN |
| `InvalidCredentialsError` | Wrong username or password, or the user is outside the search DN and filter |

### Change a setting or go back

Run `mercury auth ldap` again: each question shows the current value; press
Enter to keep it. The saved password is kept unless you pass `--bind-password`.

To go back to mock sign-in (LDAP settings are kept for later):

```bash
~/.mercury-farm/mercury auth mock
```

Settings are saved in `~/.mercury-farm/config/variables.env` (`AUTH_MODE` and
`LDAP_*`) and survive `mercury update`.

### SAML single sign-on

People sign in at your identity provider and come back to Mercury with their
email. The settings are in `~/.mercury-farm/config/variables.env`.

1. **Choose the admins first.** SAML makes nobody an admin. Before the switch,
   each future admin signs in once with the email that the identity provider will
   send, and gets the role in **Settings → Users → Grant admin**. They keep it
   after the switch.

2. **Give Mercury a fixed address.** The identity provider only accepts the
   address you register there, but Mercury follows the Mac's network address by
   default. Set `MERCURY_DOMAIN_MODE=manual` and `MERCURY_DOMAIN` to a name or IP
   address that stays the same, then run `~/.mercury-farm/mercury up`.

3. **Add Mercury to the identity provider** as a SAML application:

   | Setting there | Value |
   |---|---|
   | Reply URL (ACS URL) | `https://<MERCURY_DOMAIN>/auth/saml/callback` |
   | Entity ID (identifier, audience) | A name you choose, for example `mercury` |
   | Email | As the `email` or `mail` attribute, as the `emailaddress` claim of Entra ID and AD FS, or as the Name ID in email format |
   | Signature | On the response, on the assertion, or on both |
   | Encryption | Off |

4. **Save its certificate.** Download the signing certificate from the identity
   provider and add it to the settings:

   ```bash
   echo "SAML_ID_PROVIDER_CERT=$(base64 < ~/Downloads/idp.pem | tr -d '\n')" >> ~/.mercury-farm/config/variables.env
   ```

5. **Switch to SAML.** Change `AUTH_MODE` and add the other two lines: the sign-on
   URL (login URL, SSO URL) of the identity provider and the entity ID from step 3:

   ```bash
   AUTH_MODE=saml2
   SAML_ID_PROVIDER_ENTRY_POINT_URL='https://login.microsoftonline.com/<tenant>/saml2'
   SAML_ID_PROVIDER_ISSUER='mercury'
   ```

   Then apply it:

   ```bash
   ~/.mercury-farm/mercury up
   ```

6. **Check.** `https://<MERCURY_DOMAIN>` now opens the sign-in page of the
   identity provider. If sign-in fails, read
   `~/.mercury-farm/mercury logs mercury-auth`:

   | Log message | Fix |
   |---|---|
   | `Missing --saml-id-provider-cert` | Do step 4 |
   | `Cannot read the identity provider certificate` | The file from step 4 is not a certificate. Download it again and replace the line |
   | `Missing required arguments: saml-id-provider-entry-point-url` | Add the lines from step 5 |
   | `Invalid signature` | The identity provider signs with another certificate, or not at all. Save its current certificate (step 4) and turn its signature on (step 3) |
   | `SAML assertion audience mismatch` | The entity ID there and `SAML_ID_PROVIDER_ISSUER` differ. The message shows both |
   | `clocks skewed too much` | The clock of the Mac is wrong. Turn on **Set time and date automatically** in System Settings |
   | `Missing email in profile` | The identity provider does not send the email. Add it (step 3); the message lists what it does send |

To go back, run `~/.mercury-farm/mercury auth mock`. The SAML settings are kept.

---

## Türkçe

Mercury'de üç giriş yöntemi var. `mock` ve `ldap` arasında Mercury Mac'inde
`mercury auth` komutuyla seçim yaparsınız. `saml2` elle ayarlanır, bkz.
[SAML ile tek oturum açma](#saml-ile-tek-oturum-açma).

| Yöntem | Kim girebilir | Ne zaman kullanılır |
|---|---|---|
| `mock` (varsayılan) | Mercury'yi açabilen herkes, herhangi bir ad ve e-postayla | Güvenilir ağdaki bir lab, deneme kurulumları |
| `ldap` | Şirket dizinindeki (Active Directory, OpenLDAP) kişiler, kendi kullanıcı adı ve şifreleriyle | Ortak kullanılan lab'lar, cihazı kimin kullandığını bilmeniz gerektiğinde |
| `saml2` | Kimlik sağlayıcınızda (Entra ID, Google Workspace, Okta, Keycloak, AD FS) hesabı olanlar, onun kendi giriş sayfasında | Zaten tek oturum açma kullanan şirketler |

### Adım 1 — Mevcut yöntemi görün

```bash
~/.mercury-farm/mercury auth
```

### Adım 2 — Dizin bilgilerini toplayın

Dizin yöneticinizden şunları isteyin:

| Bilgi | Örnek | Not |
|---|---|---|
| Sunucu adresi | `ldap://dc.example.com:389` veya `ldaps://dc.example.com:636` | Mercury Mac'i bu adrese erişebilmeli |
| Şirket CA sertifikası | `sirket-ca.pem` | Sadece sertifikası şirketinizce verilmiş `ldaps://` sunucular için |
| Servis hesabı | `cn=mercury,ou=Service,dc=example,dc=com` veya Active Directory'de `EXAMPLE\mercury` | Kullanıcıları arayan, sadece okuma yetkili hesap. Dizin anonim aramaya izin veriyorsa boş bırakın |
| Servis hesabı şifresi | | Gizli olarak sorulur, hiçbir yerde yazdırılmaz |
| Kullanıcıların bulunduğu yer | `ou=People,dc=example,dc=com` | |
| Kullanıcı adı alanı | `sAMAccountName` (Active Directory) veya `uid` (OpenLDAP) | Kişilerin giriş ekranına yazdığı kullanıcı adı |
| Adminler | `QA-Admins` gibi bir grup veya kullanıcı adları | Bkz. [Kim admin olur](#kim-admin-olur) |

Her kullanıcının dizinde bir e-posta adresi olmalı (`mail`, `email` veya
`userPrincipalName`). Mercury kişileri e-postayla tanır.

### Adım 3 — LDAP'a geçin

```bash
~/.mercury-farm/mercury auth ldap
```

Komut her bilgiyi tek tek sorar, ardından giriş ve web servislerini yeniden
başlatır. Hepsini tek satırda vermek için (şifre yine gizli olarak sorulur):

```bash
~/.mercury-farm/mercury auth ldap --url ldaps://dc.example.com:636 --ca-file ~/Downloads/sirket-ca.pem --bind-dn "cn=mercury,ou=Service,dc=example,dc=com" --bind-password --search-dn "dc=example,dc=com" --search-field sAMAccountName --search-filter "(objectClass=user)" --admin-group QA-Admins --admin-user jdoe
```

CA dosyası `variables.env` içine kaydedilir; indirdiğiniz kopyayı sonra
silebilirsiniz.

Diğer seçenekler:

| Seçenek | Varsayılan | Ne yapar |
|---|---|---|
| `--username-field ALAN` | `cn` | Mercury'de kişinin adı olarak gösterilen alan |
| `--search-filter FİLTRE` | yok | Sadece belirli kişilerin girmesine izin verir, örn. `(memberOf=cn=qa,ou=Groups,dc=example,dc=com)` |
| `--timeout MS` | `1000` | Dizinden yanıt için beklenecek süre |

Script içinde şifreyi `--bind-password` yerine `MERCURY_LDAP_BIND_PASSWORD`
ortam değişkeniyle verin.

### Kim admin olur

Varsayılan girişte yeni bir kurulumun tek admini, `mercury@test.com` e-postasıyla
giriş yapan kullanıcıdır. Adminler başkalarını **Settings → Users** altında
**Grant admin** ile admin yapar.

LDAP'ta admin ayarı yapılmazsa tüm kullanıcılar normal kullanıcı olarak girer ve
kimse admin sayfalarını açamaz. En az birini seçin:

| Seçenek | Nasıl çalışır | Ne zaman |
|---|---|---|
| `--admin-group QA-Admins` | Bu dizin grubunun (`cn`) üyeleri giriş yaptığında admin olur | Erişimi dizinden yöneten ekipler |
| `--admin-user jdoe,jane@example.com` | Bu kullanıcı adları veya e-postalar giriş yaptığında admin olur | İlk admin, küçük lab'lar |
| Mercury'de **Settings → Users → Grant admin** | Bir admin, en az bir kez giriş yapmış birine yetki verir | Günlük değişiklikler |

- Mercury dizinden sadece admin yetkisi **ekler**. Mercury'de verilen admin
  yetkisi, dizinde listelenmese bile korunur.
- Dizin grubundaki veya admin listesindeki birinin yetkisini almak için önce
  onu oradan çıkarın, sonra Mercury'de **Revoke admin** kullanın. Dizin onu
  admin olarak gösterdiği sürece Mercury bir sonraki girişte yetkiyi geri verir.

### Adım 4 — Kontrol edin

`https://<MERCURY_DOMAIN>` adresini açın. Giriş ekranı artık kullanıcı adı ve
şifre ister. Giriş başarısız olursa giriş servisinin loguna bakın:

```bash
~/.mercury-farm/mercury logs mercury-auth
```

| Log mesajı | Çözüm |
|---|---|
| `unable to verify the first certificate` veya `self-signed certificate in certificate chain` | Şirket CA'sını ekleyin: `mercury auth ldap --ca-file DOSYA` |
| `getaddrinfo ENOTFOUND` | Docker sunucu adını çözemiyor. Mac'in şirket ağında veya VPN'de olduğunu kontrol edin |
| `InvalidCredentialsError` | Kullanıcı adı veya şifre yanlış ya da kullanıcı arama DN'i ve filtresinin dışında |

### Bir ayarı değiştirmek veya geri dönmek

`mercury auth ldap` komutunu tekrar çalıştırın: her soru mevcut değeri
gösterir, korumak için Enter'a basın. `--bind-password` vermediğiniz sürece
kayıtlı şifre korunur.

Mock girişe geri dönmek için (LDAP ayarları sonrası için saklanır):

```bash
~/.mercury-farm/mercury auth mock
```

Ayarlar `~/.mercury-farm/config/variables.env` dosyasında (`AUTH_MODE` ve
`LDAP_*`) saklanır ve `mercury update` sonrasında korunur.

### SAML ile tek oturum açma

Kişiler kimlik sağlayıcınızda giriş yapar ve e-postalarıyla Mercury'ye döner.
Ayarlar `~/.mercury-farm/config/variables.env` dosyasındadır.

1. **Önce adminleri seçin.** SAML kimseyi admin yapmaz. Geçişten önce, admin
   olacak her kişi kimlik sağlayıcının göndereceği e-postayla bir kez giriş yapar
   ve yetkiyi **Settings → Users → Grant admin** ile alır. Geçişten sonra yetkisi
   kalır.

2. **Mercury'ye sabit bir adres verin.** Kimlik sağlayıcı yalnızca orada
   kaydettiğiniz adresi kabul eder; Mercury ise varsayılan olarak Mac'in ağ
   adresini izler. `MERCURY_DOMAIN_MODE=manual` yazın, `MERCURY_DOMAIN` için
   değişmeyen bir ad ya da IP adresi girin. Sonra `~/.mercury-farm/mercury up`
   komutunu çalıştırın.

3. **Mercury'yi kimlik sağlayıcıya ekleyin**, SAML uygulaması olarak:

   | Oradaki ayar | Değer |
   |---|---|
   | Yanıt adresi (Reply URL, ACS URL) | `https://<MERCURY_DOMAIN>/auth/saml/callback` |
   | Entity ID (identifier, audience) | Sizin seçtiğiniz bir ad, örneğin `mercury` |
   | E-posta | `email` veya `mail` alanı, Entra ID ve AD FS'nin `emailaddress` claim'i ya da e-posta biçimindeki Name ID |
   | İmza | Yanıtta, assertion'da ya da ikisinde |
   | Şifreleme | Kapalı |

4. **Sertifikasını kaydedin.** İmza sertifikasını kimlik sağlayıcıdan indirip
   ayarlara ekleyin:

   ```bash
   echo "SAML_ID_PROVIDER_CERT=$(base64 < ~/Downloads/idp.pem | tr -d '\n')" >> ~/.mercury-farm/config/variables.env
   ```

5. **SAML'a geçin.** `AUTH_MODE` değerini değiştirin ve diğer iki satırı ekleyin:
   kimlik sağlayıcının giriş adresi (login URL, SSO URL) ve 3. adımdaki entity ID:

   ```bash
   AUTH_MODE=saml2
   SAML_ID_PROVIDER_ENTRY_POINT_URL='https://login.microsoftonline.com/<tenant>/saml2'
   SAML_ID_PROVIDER_ISSUER='mercury'
   ```

   Ardından uygulayın:

   ```bash
   ~/.mercury-farm/mercury up
   ```

6. **Kontrol edin.** `https://<MERCURY_DOMAIN>` artık kimlik sağlayıcının giriş
   sayfasını açar. Giriş başarısız olursa
   `~/.mercury-farm/mercury logs mercury-auth` çıktısına bakın:

   | Log mesajı | Çözüm |
   |---|---|
   | `Missing --saml-id-provider-cert` | 4. adımı yapın |
   | `Cannot read the identity provider certificate` | 4. adımdaki dosya bir sertifika değil. Yeniden indirip satırı değiştirin |
   | `Missing required arguments: saml-id-provider-entry-point-url` | 5. adımdaki satırları ekleyin |
   | `Invalid signature` | Kimlik sağlayıcı başka bir sertifikayla imzalıyor ya da hiç imzalamıyor. Güncel sertifikasını kaydedin (4. adım) ve imzayı açın (3. adım) |
   | `SAML assertion audience mismatch` | Oradaki entity ID ile `SAML_ID_PROVIDER_ISSUER` farklı. Mesajda ikisi de yazar |
   | `clocks skewed too much` | Mac'in saati yanlış. Sistem Ayarları'nda **Saati ve tarihi otomatik ayarla** seçeneğini açın |
   | `Missing email in profile` | Kimlik sağlayıcı e-postayı göndermiyor. Ekleyin (3. adım); mesaj neleri gönderdiğini listeler |

Geri dönmek için `~/.mercury-farm/mercury auth mock` çalıştırın. SAML ayarları
saklanır.
