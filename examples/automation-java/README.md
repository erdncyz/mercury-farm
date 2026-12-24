# Mercury Java Automation Examples / Örnekleri

Java 17 + Maven. Appium testleri için `io.appium:java-client`, REST istemcisi için `gson`.
Ruby eşleniği: [examples/automation-ruby](../automation-ruby/README.md#türkçe) ·
Detaylı API dokümanı: [docs/automation-api.md](../../docs/automation-api.md#türkçe)

Java 17 + Maven. `io.appium:java-client` for the Appium tests, `gson` for the REST client.
Ruby counterpart: [examples/automation-ruby](../automation-ruby/README.md#english) ·
Full API docs: [docs/automation-api.md](../../docs/automation-api.md#english)

| Dosya / File | Ne için? / What it is for |
| --- | --- |
| [MercuryClient.java](./src/main/java/mercury/MercuryClient.java) | Ortak istemci / Shared client: `reserve` / `useDevice` / `release` |
| [SingleRun.java](./src/main/java/mercury/SingleRun.java) | **Tekli koşum** — 1 cihaz ayır, bağlan, test koştur, bırak / **Single run** — reserve 1 device, connect, run your tests, release |
| [ParallelRun.java](./src/main/java/mercury/ParallelRun.java) | **Çoklu (paralel) koşum** — N cihazı tek grupta ayır, thread pool ile paralel koştur / **Parallel run** — reserve N devices in one group, drive them in a thread pool |
| [AppiumSession.java](./src/main/java/mercury/AppiumSession.java) | Örnek testler için yardımcı: ayır + Appium session aç + her durumda bırak / Helper for the example tests: reserve + open an Appium session + always release |
| [SettingsTestPass.java](./src/main/java/mercury/SettingsTestPass.java) | **✅ Başarılı senaryo** — Ayarlar'ı aç, bir alt sayfasına gir, doğrula, PASS / **Passing scenario** — open Settings, open one of its pages, verify it, PASS |
| [SettingsTestFail.java](./src/main/java/mercury/SettingsTestFail.java) | **❌ Başarısız senaryo** — olmayan menüyü arar, exit 1; cihaz yine bırakılır / **Failing scenario** — looks for a menu that does not exist, exit 1; the device is still released |
| [Adb.java](./src/main/java/mercury/Adb.java) | `adb connect` yardımcısı / helper |

## Hızlı başlangıç / Quick start

```bash
export MERCURY_BASE_URL=http://YOUR_DOMAIN
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
```

- `MERCURY_BASE_URL`: Mercury'nin adresi, tarayıcıdaki `/#/` olmadan. `http://` yaz: Java,
  Mercury'nin self-signed sertifikasını reddeder. / Mercury's address without the `/#/` of the
  browser. Write `http://`: Java rejects Mercury's self-signed certificate.
- `MERCURY_TOKEN`: **Settings → Keys → Access tokens** altında oluşturduğun token. / The token you
  create under **Settings → Keys → Access tokens**.
- `MERCURY_TYPE`: `android` veya `ios`. Her zaman ver: bu örnek bir koşumdaki bütün cihazlara aynı
  platform gibi bağlanır, verilmezse hepsini Android sayar. / `android` or `ios`. Always set it: this
  example connects all devices of a run as one platform, and takes them for Android without it.

Tekli koşum / Single run:

```bash
mvn -q compile exec:java -Dexec.mainClass=mercury.SingleRun
```

Çoklu koşum / Parallel run:

```bash
MERCURY_AMOUNT=2 mvn -q compile exec:java -Dexec.mainClass=mercury.ParallelRun
```

## Örnek Appium test senaryoları / Example Appium test scenarios

Appium'u başlat; UiAutomator2/XCUITest sürücüsü kurulu olmalı. / Start Appium; its
UiAutomator2/XCUITest driver must be installed.

```bash
appium --address 127.0.0.1 --port 4723 &
```

✅ Başarılı senaryo (exit 0) / Passing scenario (exit 0):

```bash
mvn -q compile exec:java -Dexec.mainClass=mercury.SettingsTestPass
```

❌ Başarısız senaryo (exit 1, cihaz yine bırakılır) / Failing scenario (exit 1, the device is still
released):

```bash
mvn -q compile exec:java -Dexec.mainClass=mercury.SettingsTestFail
```

Yerel Appium yerine Mercury'nin Appium'unu kullanmak için
`APPIUM_URL=http://YOUR_DOMAIN/appium` ver ve yukarıdaki `appium` komutunu atla;
Android `adb connect`'ini Mercury yapar. Bkz. [Appium](../../docs/appium-integration.md#türkçe).

To use Mercury's Appium instead of a local one, set
`APPIUM_URL=http://YOUR_DOMAIN/appium` and skip the `appium` command above;
Mercury runs Android's `adb connect` itself. See
[Appium](../../docs/appium-integration.md).

iOS'ta/On iOS, Mercury'nin döndürdüğü şemasız `HOST:PORT` WDA adresi Java
helper tarafından otomatik olarak `http://HOST:PORT` biçimine getirilir / the
Java helper automatically normalizes Mercury's bare `HOST:PORT` WDA endpoint
to `http://HOST:PORT`.

## Ortam değişkenleri / Environment variables

[Ruby örnekleriyle aynı](../automation-ruby/README.md#ortam-değişkenleri) /
[same as the Ruby examples](../automation-ruby/README.md#environment-variables):
`MERCURY_BASE_URL`, `MERCURY_TOKEN`, `MERCURY_TYPE`, `MERCURY_SERIALS`,
`MERCURY_AMOUNT`, `MERCURY_TIMEOUT`, `MERCURY_RUN`, `CI_JOB_URL`,
`MERCURY_HOLD_SECONDS`, `APPIUM_URL`.

## Akış / Workflow

Temel akış Ruby örnekleriyle aynıdır (reserve → useDevice → adb connect/WDA →
test → release), ancak Java yardımcısı Ruby'deki `MERCURY_ADB_SSH` ve platform
auto-detect kolaylıklarını içermez; `MERCURY_TYPE` değerini açıkça ver.
Diyagramlar için: [automation-ruby/README.md](../automation-ruby/README.md#akış--workflow)

The core flow matches the Ruby examples (reserve → useDevice → adb connect/WDA
→ test → release), but the Java helper does not implement Ruby's
`MERCURY_ADB_SSH` or platform auto-detection; set `MERCURY_TYPE` explicitly.
See the diagrams in
[automation-ruby/README.md](../automation-ruby/README.md#workflow).
