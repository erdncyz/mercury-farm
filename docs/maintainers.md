# Maintainers (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

---

## English

This page is for people who build Mercury from source or publish releases.
Users install releases as described in [Installation](./getting-started.md).

### Build from source

Building the image from source requires access to the private `mercury-ui`
submodule. Use the Node.js version in `.nvmrc`. Authorized maintainers:

```bash
git clone --recurse-submodules https://github.com/erdncyz/mercury-farm.git
cd mercury-farm
npm ci
npm --prefix ./ui ci
bash scripts/fetch-wda.sh
npm run stack:up:macos
./scripts/start-ios-provider.sh
```

`npm --prefix ./ui ci` installs the packages of the UI (private submodule),
`fetch-wda.sh` downloads the WebDriverAgent Xcode project for iOS, and
`stack:up:macos` builds the image on this Mac, including the UI.

Commit UI changes and bump the submodule pointer in one step:

```bash
npm run ui:commit -- "your message"
```

The command also pushes to both repositories, so both need a checked-out branch
that exists on GitHub. In a fresh clone `ui` has none (`git -C ui checkout main`),
and `main` of this repository accepts changes through pull requests only.

### Run the tests

Run these from the repository root, after the install steps above (`npm ci` and
`npm --prefix ./ui ci`), on the Node.js version in `.nvmrc`:

| Command | What it runs |
|---|---|
| `node scripts/smoke-test.mjs` | The check GitHub runs on every pull request |
| `node --test test/*.test.js` | Backend tests (Node.js test runner) |
| `NODE_OPTIONS=--no-experimental-webstorage npm --prefix ./ui run test:unit` | UI tests (Vitest) |

- Name the backend test files as shown. A bare `node --test` also runs the helper
  files in `test/fakes`, scripts and test files of the UI.
- Run the backend tests on a Mac with the Xcode command line tools. Some use
  macOS programs such as `xcrun swiftc`; tests that are for macOS only are
  skipped elsewhere.
- The tests that need a MongoDB are skipped without one. To run them, set
  `MERCURY_TEST_MONGODB_URL` (`test/adb-keys.test.js`) and `MERCURY_TEST_MONGO`
  (`test/mercury-logs.test.js`) to the URL of a MongoDB that holds nothing you
  need. One check in `test/api-cache.test.js` needs a built UI
  (`npm run ui:build`).
- On Node.js 26 the UI tests need the `NODE_OPTIONS` part: without it Node's own
  `localStorage` hides the one of the test page.
- GitHub runs the smoke test on pull requests and a few of the backend test files
  before a release. Run the rest yourself before you push.

### WebDriverAgent

WebDriverAgent development moved from `appium/WebDriverAgent` to the
[`appium/appium-ios`](https://github.com/appium/appium-ios/tree/main/packages/webdriveragent)
monorepo. Mercury does not track it in git; `scripts/fetch-wda.sh` downloads
the Xcode project from the `appium-webdriveragent` npm package into
`WebDriverAgent/` (gitignored). The pinned version is `config.wdaVersion` in
`package.json`. Release bundles and `scripts/deploy-ios-provider-runtime.sh`
fetch it automatically; the `WebDriverAgent Update` workflow opens a weekly PR
when a newer version is published.

After a `git pull` that changes the pinned version:

```bash
bash scripts/fetch-wda.sh
```

`scripts/fetch-wda.sh` applies Mercury's own change to WebDriverAgent
(`scripts/wda-screen-points.patch`) only to the version named in its
`if [ "$version" = ... ]` line and skips it without a message for any other
version. The weekly PR changes only `package.json`. Bump the version as follows,
and complete the weekly PR in the same way before you merge it:

1. Set the new version in `package.json`, and by hand in that line of
   `scripts/fetch-wda.sh`:

   ```bash
   npm pkg set config.wdaVersion=X.Y.Z
   ```

2. Download it. If the script stops with an error, adapt the patch. Check the
   patched files in `WebDriverAgent/` even without an error: a change can land in
   the wrong place without a message. Some parts of the patch have no surrounding
   code lines and go to a fixed line number, even if the code there has moved.

   ```bash
   bash scripts/fetch-wda.sh
   ```

3. Test taps and swipes on a real device below iOS 27. On newer devices Mercury
   does not use WebDriverAgent for touches.
4. Commit the changed files together:

   ```bash
   git commit -am "chore(deps): bump WebDriverAgent to X.Y.Z"
   ```

> **Signing survives upgrades only via `.ios-provider.env`.** Bumping
> WebDriverAgent replaces the Xcode project, so a `DEVELOPMENT_TEAM` set inside
> `WebDriverAgent.xcodeproj` is lost. Devices below iOS 27 and Appium sessions on
> iOS then fail with
> `Signing for "WebDriverAgentRunner" requires a development team`. Save the
> team with `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]` (or
> `bash scripts/wda-signing.sh` in a checkout), which writes
> `.ios-provider.env` (gitignored, preserved across deploys).

### Publish a stable release

`package.json` is the release version source. `main` is protected: the `smoke`
check is required for everyone, so changes reach `main` through pull requests,
not through `git push origin main`.

To publish a version, prepare it in a pull request:

1. Set the version in `package.json` and `package-lock.json`:

   ```bash
   npm version X.Y.Z --no-git-tag-version
   ```

2. Add a `## [X.Y.Z]` section to `CHANGELOG.md`. The release notes are taken from
   it; without it GitHub lists the merged pull requests.
3. Squash-merge the pull request so that the commit message on `main` starts with
   `chore(release): vX.Y.Z`. GitHub takes the pull request title, or the commit
   title when the pull request has a single commit.

The **Release Mercury** workflow runs for every commit on `main` whose message
starts with `chore(release):`. It creates the Git tag, multi-architecture GHCR
image, macOS bundle, checksum, and GitHub Release together. Do not create
release tags by hand. If the workflow stops halfway, run it again for the same
commit; it continues with what is missing.

Any other merge to `main` starts the **Auto Version Bump** workflow instead. It
picks the next version from the commit messages:

- `feat:` -> minor bump
- `type(scope)!:` or `BREAKING CHANGE` -> major bump
- all other commits -> patch bump

It then opens a `chore/release-vX.Y.Z` pull request with auto-merge, waits up to
30 minutes for it to merge and starts the release workflow. A maintainer has to
approve the check of that pull request; otherwise the version workflow fails and
the pull request stays open. If it merges later, check that **Release Mercury**
runs, and start it on `main` yourself if it does not.

Add `[skip ci]` to the merge commit of changes that must not produce a release,
such as documentation-only updates.

### Releases, tags and packages

Each stable version has three matching parts:

- **GitHub Release**: the user-facing download with `install.sh`, the macOS host
  bundle, checksum, and release notes.
- **Git tag**: the immutable source marker for maintainers. Users do not need to
  clone or download a tag.
- **GHCR package**: `ghcr.io/erdncyz/mercury-farm:vX.Y.Z`, containing the backend
  and compiled UI. `mercury up` pulls it automatically.

The release, tag, and package always use the same `vX.Y.Z`. `stable` and `latest`
point to the newest stable image, while normal installations pin the immutable
image digest to prevent host/UI version drift or tag mutation.

Manual image pull, normally not needed:

```bash
docker pull ghcr.io/erdncyz/mercury-farm:stable
```

---

## Türkçe

Bu sayfa Mercury'yi kaynaktan derleyen veya sürüm yayınlayanlar içindir.
Kullanıcılar sürümleri [Kurulum](./getting-started.md#türkçe) rehberindeki gibi
kurar.

### Kaynaktan derle

Image'ı kaynaktan derlemek için özel `mercury-ui` submodule'üne erişim gerekir.
`.nvmrc` içindeki Node.js sürümünü kullanın. Yetkili bakımcılar:

```bash
git clone --recurse-submodules https://github.com/erdncyz/mercury-farm.git
cd mercury-farm
npm ci
npm --prefix ./ui ci
bash scripts/fetch-wda.sh
npm run stack:up:macos
./scripts/start-ios-provider.sh
```

`npm --prefix ./ui ci` arayüzün paketlerini kurar (özel submodule),
`fetch-wda.sh` iOS için WebDriverAgent Xcode projesini indirir,
`stack:up:macos` ise image'ı arayüzle birlikte bu Mac'te derler.

Arayüz değişikliklerini ve submodule işaretçisini tek adımda commit'lemek için:

```bash
npm run ui:commit -- "mesajınız"
```

Komut iki depoya push da yapar; bu yüzden ikisinde de GitHub'da bulunan bir
branch'te olmanız gerekir. Yeni bir clone'da `ui` hiçbir branch'te değildir
(`git -C ui checkout main`), bu deponun `main` branch'i de değişiklikleri yalnızca
pull request ile kabul eder.

### Testleri çalıştır

Testleri depo kökünde, yukarıdaki kurulum adımlarından (`npm ci` ve
`npm --prefix ./ui ci`) sonra, `.nvmrc` içindeki Node.js sürümüyle çalıştırın:

| Komut | Ne çalıştırır |
|---|---|
| `node scripts/smoke-test.mjs` | GitHub'ın her pull request'te çalıştırdığı kontrol |
| `node --test test/*.test.js` | Backend testleri (Node.js test runner) |
| `NODE_OPTIONS=--no-experimental-webstorage npm --prefix ./ui run test:unit` | Arayüz testleri (Vitest) |

- Backend test dosyalarını yukarıdaki gibi adlarıyla verin. Dosya adı verilmezse
  `node --test`, `test/fakes` altındaki yardımcı dosyaları, script'leri ve
  arayüzün test dosyalarını da test sanıp çalıştırır.
- Backend testlerini Xcode komut satırı araçları kurulu bir Mac'te çalıştırın.
  Bazıları `xcrun swiftc` gibi macOS programlarını kullanır; yalnızca macOS için
  olan testler diğer sistemlerde atlanır.
- MongoDB isteyen testler, MongoDB yoksa atlanır. Çalıştırmak için
  `MERCURY_TEST_MONGODB_URL` (`test/adb-keys.test.js`) ve `MERCURY_TEST_MONGO`
  (`test/mercury-logs.test.js`) değişkenlerine, içindeki verilere ihtiyacınız
  olmayan bir MongoDB'nin adresini yazın. `test/api-cache.test.js` içindeki bir
  kontrol derlenmiş arayüz ister (`npm run ui:build`).
- Node.js 26'da arayüz testleri için `NODE_OPTIONS` bölümü gereklidir: onsuz,
  Node'un kendi `localStorage`'ı test sayfasınınkini gizler.
- GitHub pull request'lerde smoke testini, sürümden önce de backend test
  dosyalarından birkaçını çalıştırır. Kalanını push etmeden önce kendiniz
  çalıştırın.

### WebDriverAgent

WebDriverAgent geliştirmesi `appium/WebDriverAgent` deposundan
[`appium/appium-ios`](https://github.com/appium/appium-ios/tree/main/packages/webdriveragent)
monorepo'suna taşındı. Mercury onu git'te izlemez; `scripts/fetch-wda.sh` Xcode
projesini `appium-webdriveragent` npm paketinden `WebDriverAgent/` klasörüne
indirir (`.gitignore` içindedir). Sürüm, `package.json` içindeki
`config.wdaVersion` ile sabitlenir. Sürüm paketleri ve
`scripts/deploy-ios-provider-runtime.sh` onu kendiliğinden indirir; yeni bir
sürüm yayınlandığında `WebDriverAgent Update` iş akışı haftalık bir pull request
açar.

Sabitlenen sürümü değiştiren bir `git pull`'dan sonra:

```bash
bash scripts/fetch-wda.sh
```

`scripts/fetch-wda.sh`, Mercury'nin WebDriverAgent yamasını
(`scripts/wda-screen-points.patch`) yalnızca içindeki `if [ "$version" = ... ]`
satırında yazan sürüme uygular; başka sürümde yamayı uyarı vermeden atlar.
Haftalık pull request yalnızca `package.json`'ı değiştirir. Sürümü şöyle
yükseltin, haftalık pull request'i de merge etmeden önce aynı şekilde tamamlayın:

1. Yeni sürümü `package.json`'a, elle de `scripts/fetch-wda.sh` içindeki o satıra
   yazın:

   ```bash
   npm pkg set config.wdaVersion=X.Y.Z
   ```

2. Yeni sürümü indirin. Script hatayla durursa yamayı uyarlayın. Hata çıkmasa da
   `WebDriverAgent/` içindeki yamalanmış dosyaları kontrol edin: bir değişiklik
   uyarı verilmeden yanlış yere eklenebilir. Yamanın bazı bölümlerinde çevredeki
   kod satırları bulunmaz; bu bölümler, kod kaymış olsa bile hep aynı satır
   numarasına eklenir.

   ```bash
   bash scripts/fetch-wda.sh
   ```

3. iOS 27 altı gerçek bir cihazda dokunma ve kaydırmayı deneyin. Mercury daha yeni
   cihazlarda dokunma için WebDriverAgent kullanmaz.
4. Değişen dosyaları birlikte commit'leyin:

   ```bash
   git commit -am "chore(deps): bump WebDriverAgent to X.Y.Z"
   ```

> **İmzalama ayarı yükseltmede yalnızca `.ios-provider.env` ile korunur.**
> WebDriverAgent yükseltilince Xcode projesi değişir; `WebDriverAgent.xcodeproj`
> içinde ayarlanmış bir `DEVELOPMENT_TEAM` kaybolur. O zaman iOS 27 altı cihazlar
> ve iOS'taki Appium oturumları
> `Signing for "WebDriverAgentRunner" requires a development team` hatası verir.
> Ekibi `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]` ile (kaynak
> deposunda `bash scripts/wda-signing.sh` ile) kaydedin; komut bunu
> `.ios-provider.env` dosyasına yazar (`.gitignore` içindedir, yeniden kurulumda
> korunur).

### Kararlı sürüm yayınla

Sürüm numarasının kaynağı `package.json`'dır. `main` korumalıdır: `smoke`
kontrolü herkes için zorunludur, bu yüzden değişiklikler `main`'e
`git push origin main` ile değil pull request ile girer.

Yayınlayacağınız sürümü bir pull request'te hazırlayın:

1. Sürümü `package.json` ve `package-lock.json` içinde ayarlayın:

   ```bash
   npm version X.Y.Z --no-git-tag-version
   ```

2. `CHANGELOG.md` dosyasına `## [X.Y.Z]` bölümünü ekleyin. Sürüm notları bu
   bölümden alınır; bölüm yoksa GitHub, merge edilen pull request'leri listeler.
3. Pull request'i, `main`'deki commit mesajı `chore(release): vX.Y.Z` ile
   başlayacak şekilde squash merge edin. GitHub pull request'in başlığını, tek
   commit'li bir pull request'te ise commit'in başlığını kullanır.

**Release Mercury** iş akışı, `main`'de mesajı `chore(release):` ile başlayan her
commit için çalışır. Git tag'ini, çok mimarili GHCR image'ını, macOS paketini,
checksum'ı ve GitHub Release'i birlikte üretir. Sürüm tag'lerini elle
oluşturmayın. İş akışı yarıda kalırsa aynı commit için yeniden çalıştırın; eksik
kalanlarla devam eder.

`main`'e yapılan diğer her merge ise **Auto Version Bump** iş akışını başlatır. Bu
iş akışı sonraki sürümü commit mesajlarından belirler:

- `feat:` -> minor artış
- `type(scope)!:` veya `BREAKING CHANGE` -> major artış
- diğer tüm commit'ler -> patch artışı

Ardından auto-merge'li bir `chore/release-vX.Y.Z` pull request'i açar, merge
edilmesini en fazla 30 dakika bekler ve sürüm iş akışını başlatır. Bu pull
request'in kontrolünü bir bakımcının onaylaması gerekir; onaylanmazsa sürüm
artırma iş akışı hatayla biter ve pull request açık kalır. Sonradan merge edilirse
**Release Mercury**'nin çalıştığını kontrol edin, çalışmıyorsa `main` için kendiniz
başlatın.

Yalnızca dokümantasyonu güncelleyenler gibi sürüm üretmemesi gereken
değişikliklerin merge commit'ine `[skip ci]` ekleyin.

### Release'ler, tag'ler ve paketler

Her kararlı sürüm birbiriyle eşleşen üç parçadan oluşur:

- **GitHub Release**: kullanıcıların indirdiği `install.sh`, macOS host paketi,
  checksum ve sürüm notları.
- **Git tag**: bakımcılar için kaynağın değişmez işareti. Kullanıcıların bir tag'i
  clone'laması ya da indirmesi gerekmez.
- **GHCR paketi**: `ghcr.io/erdncyz/mercury-farm:vX.Y.Z`; backend'i ve derlenmiş
  arayüzü içerir. `mercury up` onu kendiliğinden çeker.

Release, tag ve paket her zaman aynı `vX.Y.Z` sürümünü taşır. `stable` ve `latest`
en yeni kararlı image'ı gösterir. Normal kurulumlar ise image'ın değişmez
digest'ini sabitler; böylece host ile arayüz sürümleri ayrışmaz ve bir tag'in
değişmesi kurulumu etkilemez.

Image'ı elle çekmek için (normalde gerekmez):

```bash
docker pull ghcr.io/erdncyz/mercury-farm:stable
```
