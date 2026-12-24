# Mercury Playwright Automation Examples / Örnekleri

Node.js 20+ · tek bağımlılık `playwright`. Rezervasyon istemcisi bağımlılıksızdır (global `fetch`).
Ruby eşleniği: [examples/automation-ruby](../automation-ruby/README.md#türkçe) ·
Detaylı API dokümanı: [docs/automation-api.md](../../docs/automation-api.md#türkçe)

Node.js 20+ · the only dependency is `playwright`. The reservation client has none (global `fetch`).
Ruby counterpart: [examples/automation-ruby](../automation-ruby/README.md#english) ·
Full API docs: [docs/automation-api.md](../../docs/automation-api.md#english)

> ⚠️ **Playwright yalnızca Android sürer** (deneysel `_android` API'si, adb üzerinden cihazdaki
> Chrome'u kontrol eder). **iOS için** Appium tabanlı örneklere bak:
> [automation-ruby](../automation-ruby/README.md#türkçe) veya [automation-java](../automation-java/README.md).
>
> ⚠️ **Playwright drives Android only** (experimental `_android` API controlling Chrome on the
> device over adb). **For iOS** use the Appium-based examples:
> [automation-ruby](../automation-ruby/README.md#english) or [automation-java](../automation-java/README.md).

| Dosya / File | Ne için? / What it is for |
| --- | --- |
| [mercury-client.mjs](./mercury-client.mjs) | Ortak istemci (bağımlılıksız) / Shared client (no dependencies): `reserve` / `useDevice` / `release` |
| [single-run.mjs](./single-run.mjs) | **Tekli koşum** — 1 cihaz ayır, adb connect, test koştur, bırak / **Single run** — reserve 1 device, adb connect, run your tests, release |
| [parallel-run.mjs](./parallel-run.mjs) | **Çoklu (paralel) koşum** — N cihazı tek grupta ayır, `Promise.allSettled` ile paralel koştur / **Parallel run** — reserve N devices in one group and drive them at the same time |
| [android-session.mjs](./android-session.mjs) | Örnek testler için yardımcı: ayır + Playwright'ı cihaza bağla + her durumda bırak / Helper for the example tests: reserve + attach Playwright to the device + always release |
| [web-test-pass.mjs](./web-test-pass.mjs) | **✅ Başarılı senaryo** — cihazda Chrome'da sayfa aç, düğmesine bas, sonucu doğrula, PASS / **Passing scenario** — open a page in Chrome on the device, press its button, verify the result, PASS |
| [web-test-fail.mjs](./web-test-fail.mjs) | **❌ Başarısız senaryo** — olmayan elementi bekler, exit 1; cihaz yine bırakılır / **Failing scenario** — waits for an element that does not exist, exit 1; the device is still released |

## Hızlı başlangıç / Quick start

```bash
npm install
export MERCURY_BASE_URL=http://YOUR_DOMAIN
export MERCURY_TOKEN=YOUR_TOKEN
```

- `npm install` Playwright'ı kurar. / `npm install` installs Playwright.
- `MERCURY_BASE_URL`: Mercury'nin adresi, tarayıcıdaki `/#/` olmadan. `http://` yaz: Node.js,
  Mercury'nin self-signed sertifikasını reddeder. / Mercury's address without the `/#/` of the
  browser. Write `http://`: Node.js rejects Mercury's self-signed certificate.
- `MERCURY_TOKEN`: **Settings → Keys → Access tokens** altında oluşturduğun token. / The token you
  create under **Settings → Keys → Access tokens**.

Tekli koşum / Single run:

```bash
node single-run.mjs
```

Çoklu koşum / Parallel run:

```bash
MERCURY_AMOUNT=2 node parallel-run.mjs
```

## Örnek test senaryoları / Example test scenarios

✅ Chrome'da sayfa açar, düğmeye basar, başlığı doğrular ve geçer (exit 0). / Opens a page in
Chrome, presses its button, checks the heading and passes (exit 0).

```bash
node web-test-pass.mjs
```

❌ Olmayan bir elementi bekler ve başarısız olur (exit 1, cihaz yine bırakılır). / Waits for an
element that does not exist and fails (exit 1, the device is still released).

```bash
node web-test-fail.mjs
```

Gereksinimler / Requirements:

- Cihazda **Chrome** kurulu olmalı / Chrome must be installed on the device
- `adb` bu makinede çalışmalı (Playwright yerel adb'yi kullanır) / `adb` must work on this machine
- Bu makinenin `~/.android/adbkey.pub` anahtarı Mercury'de **Settings → Keys → ADB keys** altında kayıtlı olmalı / This machine's `~/.android/adbkey.pub` must be registered under Mercury **Settings → Keys → ADB keys**
- Android 11+ önerilir (Playwright Android desteği deneyseldir) / Android 11+ recommended

## Ortam değişkenleri / Environment variables

[Ruby örnekleriyle aynı](../automation-ruby/README.md#ortam-değişkenleri) /
[same as the Ruby examples](../automation-ruby/README.md#environment-variables):
`MERCURY_BASE_URL`, `MERCURY_TOKEN`, `MERCURY_SERIALS`, `MERCURY_AMOUNT`,
`MERCURY_TIMEOUT`, `MERCURY_RUN`, `CI_JOB_URL`, `MERCURY_HOLD_SECONDS`.
(`MERCURY_TYPE` yok — Playwright her zaman Android ayırır / not needed, always Android.)

## Akış / Workflow

Appium yerine Playwright'ın adb tabanlı Android sürücüsü kullanılır; geri kalan akış aynıdır:
reserve → useDevice → `adb connect` → Playwright `_android.devices()` → Chrome → release.
Diyagramlar için: [automation-ruby/README.md](../automation-ruby/README.md#akış--workflow)

Instead of Appium, Playwright's adb-based Android driver is used; the rest of the flow is
identical: reserve → useDevice → `adb connect` → Playwright `_android.devices()` → Chrome →
release. See the diagrams in [automation-ruby/README.md](../automation-ruby/README.md#workflow).

Merkezi Appium ayarları (`APPIUM_URL`, `MERCURY_ADB_SSH`) bu örnek için geçerli
değildir; Playwright ve `adb connect` aynı test makinesinde çalışır.

Central Appium settings (`APPIUM_URL`, `MERCURY_ADB_SSH`) do not apply to this
example; Playwright and `adb connect` run on the same test machine.
