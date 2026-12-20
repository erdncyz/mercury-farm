# Sign-in methods

[English](#english) · [Türkçe](#türkçe) · [Documentation](./index.md)

---

## English

Mercury has two sign-in methods. You choose one with the `mercury auth` command
on the Mercury Mac.

| Method | Who can sign in | When to use it |
|---|---|---|
| `mock` (default) | Anyone who can open Mercury, with any name and email | A lab on a trusted network, trials |
| `ldap` | People in your company directory (Active Directory, OpenLDAP), with their own username and password | Shared labs, when you need to know who used a device |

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

Without an admin setting, every LDAP user signs in as a regular user and nobody
can open the admin pages. Choose at least one:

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

---

## Türkçe

Mercury'de iki giriş yöntemi var. Hangisinin kullanılacağını Mercury Mac'inde
`mercury auth` komutuyla seçersiniz.

| Yöntem | Kim girebilir | Ne zaman kullanılır |
|---|---|---|
| `mock` (varsayılan) | Mercury'yi açabilen herkes, herhangi bir ad ve e-postayla | Güvenilir ağdaki bir lab, deneme kurulumları |
| `ldap` | Şirket dizinindeki (Active Directory, OpenLDAP) kişiler, kendi kullanıcı adı ve şifreleriyle | Ortak kullanılan lab'lar, cihazı kimin kullandığını bilmeniz gerektiğinde |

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

Admin ayarı yapılmazsa tüm LDAP kullanıcıları normal kullanıcı olarak girer ve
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
