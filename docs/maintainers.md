# Maintainers (EN)

[Documentation index](./index.md)

This page is for people who build Mercury from source or publish releases.
Users install releases as described in [Installation](./getting-started.md).

---

## Build from source

Building the image from source requires access to the private `mercury-ui`
submodule. Authorized maintainers:

```bash
git clone --recurse-submodules https://github.com/erdncyz/mercury-farm.git
cd mercury-farm
npm ci
npm --prefix ./ui ci          # UI deps (private submodule)
bash scripts/fetch-wda.sh     # WebDriverAgent Xcode project (iOS)
npm run stack:up:macos        # builds the image locally (compiles the UI)
./scripts/start-ios-provider.sh
```

Commit UI changes and bump the submodule pointer in one step:

```bash
npm run ui:commit -- "your message"
```

### WebDriverAgent

WebDriverAgent development moved from `appium/WebDriverAgent` to the
[`appium/appium-ios`](https://github.com/appium/appium-ios/tree/main/packages/webdriveragent)
monorepo. Mercury does not track it in git; `scripts/fetch-wda.sh` downloads
the Xcode project from the `appium-webdriveragent` npm package into
`WebDriverAgent/` (gitignored). The pinned version is `config.wdaVersion` in
`package.json` (currently **17.6.0**). Release bundles and
`scripts/deploy-ios-provider-runtime.sh` fetch it automatically; the
`WebDriverAgent Update` workflow opens a weekly PR when a newer version is
published.

After a `git pull` that changes the pinned version:

```bash
bash scripts/fetch-wda.sh
```

Manual bump to a specific WDA version:

```bash
npm pkg set config.wdaVersion=X.Y.Z
bash scripts/fetch-wda.sh
git commit -am "chore(deps): bump WebDriverAgent to X.Y.Z"
```

> **Signing survives upgrades only via `.ios-provider.env`.** Bumping
> WebDriverAgent replaces the Xcode project, so a `DEVELOPMENT_TEAM` set inside
> `WebDriverAgent.xcodeproj` is lost and every iOS worker then dies with
> `Signing for "WebDriverAgentRunner" requires a development team`. Save the
> team with `~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]` (or
> `bash scripts/wda-signing.sh` in a checkout), which writes
> `.ios-provider.env` (gitignored, preserved across deploys).

### Publish a stable release

`package.json` is the release version source, but maintainers do not bump it
manually anymore. Push to `main` with Conventional Commit messages and Mercury
bumps the version automatically:

```bash
git push origin main
```

Version rules:

- `feat:` -> minor bump
- `type(scope)!:` or `BREAKING CHANGE` -> major bump
- all other commits -> patch bump

On push, the version workflow creates a `chore(release): vX.Y.Z` commit with
updated package files, then dispatches the release workflow for `main`. The
release workflow creates the Git tag, multi-architecture GHCR image, macOS
bundle, checksum, and GitHub Release together. Do not create release tags by hand.

- A commit whose message starts with `chore(release): vX.Y.Z` (with the version
  already in `package.json` and `CHANGELOG.md`) skips the bump and publishes
  that version directly.
- Add `[skip ci]` to the merge commit of changes that must not produce a
  release, such as documentation-only updates.

### Releases, tags and packages

Each stable version has three matching parts:

- **GitHub Release**: the user-facing download with `install.sh`, the macOS host
    bundle, checksum, and release notes.
- **Git tag**: the immutable source marker for maintainers. Users do not need to
    clone or download a tag.
- **GHCR package**: `ghcr.io/erdncyz/mercury-farm:vX.Y.Z`, containing the backend
    and compiled UI. The installer pulls it automatically.

The release, tag, and package always use the same `vX.Y.Z`. `stable` and `latest`
point to the newest stable image, while normal installations pin the immutable
image digest to prevent host/UI version drift or tag mutation.

Manual image pull, normally not needed:

```bash
docker pull ghcr.io/erdncyz/mercury-farm:stable
```

---

## Bakımcılar (TR)

Bu sayfa Mercury'yi kaynaktan derleyen veya sürüm yayınlayanlar içindir.
Kullanıcılar sürümleri [Kurulum](./getting-started.md#türkçe) rehberindeki gibi
kurar. Özet:

- Kaynaktan derleme için özel `mercury-ui` submodule'üne erişim gerekir; komutlar
  yukarıdaki *Build from source* bölümündedir.
- UI değişikliklerini ve submodule işaretçisini birlikte göndermek için:
  `npm run ui:commit -- "mesaj"`.
- WebDriverAgent sürümü `package.json` içindeki `config.wdaVersion` ile
  sabitlenir; `bash scripts/fetch-wda.sh` indirir.
- `main`'e Conventional Commit ile push edilince sürüm otomatik artar
  (`feat:` minor, `!`/`BREAKING CHANGE` major, diğerleri patch) ve sürüm iş
  akışı tag, GHCR image'ı, macOS paketi ve GitHub Release'i birlikte üretir.
  `chore(release): vX.Y.Z` başlıklı bir commit doğrudan o sürümü yayınlar.
  Sürüm üretmemesi gereken commit'lere `[skip ci]` ekleyin. Tag'leri elle
  oluşturmayın.
