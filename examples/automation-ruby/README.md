# Mercury Ruby Automation Examples / Örnekleri

[English](#english) · [Türkçe](#türkçe) · [Automation API](../../docs/automation-api.md)

---

## English

No extra gems required to reserve and release devices: the client and the run
scripts use only the Ruby stdlib (`net/http`). The
[Appium test scenarios](#example-appium-test-scenarios) need one gem. Full API
documentation: [docs/automation-api.md](../../docs/automation-api.md)

| File | What it is for |
| --- | --- |
| [mercury_client.rb](./mercury_client.rb) | Shared client: `reserve` / `use_device` / `release` |
| [single_run.rb](./single_run.rb) | **Single run** — reserve 1 device, connect, run your tests, release |
| [parallel_run.rb](./parallel_run.rb) | **Parallel run** — reserve N devices in one group and drive them in parallel threads |
| [appium_session.rb](./appium_session.rb) | Helper for the example tests: reserve + open an Appium session + always release |
| [settings_test_pass.rb](./settings_test_pass.rb) | **✅ Passing scenario** — open Settings, open one of its pages, verify it, finish with PASS |
| [settings_test_fail.rb](./settings_test_fail.rb) | **❌ Failing scenario** — looks for a menu that does not exist, FAIL (exit 1), but the device is still released |
| [test_mercury_client.rb](./test_mercury_client.rb) | Local contract test: client + single/parallel script flows (no device needed) |

### Quick start

```bash
export MERCURY_BASE_URL=http://YOUR_DOMAIN
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
```

- `MERCURY_BASE_URL` is Mercury's address without the `/#/` of the browser. Write
  `http://`: Ruby rejects Mercury's self-signed certificate.
- `MERCURY_TOKEN` is a token that you create under
  **Settings → Keys → Access tokens**.
- `MERCURY_TYPE` is `android` or `ios`. Always set it for runs on one platform.

Single run:

```bash
ruby single_run.rb
```

Parallel run with two devices:

```bash
MERCURY_AMOUNT=2 ruby parallel_run.rb
```

The local contract test needs no Mercury deployment and no device:

```bash
ruby test_mercury_client.rb
```

### Example Appium test scenarios

Two ready end-to-end scenarios with a real Appium session. They need Ruby 3.1 or newer
(`ruby --version`) and a single gem:

```bash
gem install appium_lib_core
```

Besides the three values of the quick start, set the address of the Appium server. This
is Mercury's Appium, so you need no Appium of your own:

```bash
export APPIUM_URL=http://YOUR_DOMAIN/appium
```

✅ Passing scenario (exit 0):

```bash
ruby settings_test_pass.rb
```

❌ Failing scenario (exit 1):

```bash
ruby settings_test_fail.rb
```

- **Passing scenario**: opens the Settings app. On iOS it taps the "General/Genel" cell and verifies that screen; on Android it taps the second row of the list and verifies that its page opened.
- **Failing scenario**: opens Settings, then looks for a menu item that does not exist, on purpose. It fails with `NoSuchElementError` and the script ends with `exit 1` (red in CI), but thanks to the `ensure` block the device is **still released** and the run is closed on Builds.
- Both tests leave reserving and releasing to the [appium_session.rb](./appium_session.rb) helper — copy the same pattern for your own tests.
- All examples report the result on release (`result=passed|failed`); the run's status on the Builds page then reads `Passed` or `Failed`.
- `appium_session.rb` also reports the scenario of the run with `PUT /api/v1/builds/{id}/scenarios` — click the run on Builds to see the scenario list. In projects with many scenarios (e.g. Cucumber), send all of them to the same endpoint in one list: `client.report_scenarios(group_id, [{name:, status:, durationSec:, error:}, ...])`.
- On iOS, if the `remoteConnectUrl` that Mercury returns has no scheme (`HOST:PORT`), the helper turns it into `http://HOST:PORT` for Appium; you do not have to enter the WDA address by hand.

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `MERCURY_BASE_URL` | yes | Farm address, e.g. `http://YOUR_DOMAIN`; with `https://` Ruby rejects the self-signed certificate |
| `MERCURY_TOKEN` | yes | Access token (**do not write it into the code**, keep it as a secret) |
| `MERCURY_TYPE` | recommended | `android` or `ios`. Without it, `single_run.rb` and `parallel_run.rb` take any free device and detect the platform from the device data; `settings_test_*` reserve an Android device |
| `MERCURY_SERIALS` | no | Comma-separated serial list for specific devices; takes precedence over the filters. Scripts that use one device take the first serial |
| `MERCURY_AMOUNT` | no | Number of devices (`parallel_run.rb`, default 2; non-admins at most 2) |
| `MERCURY_TIMEOUT` | no | Seconds without use after which the run closes by itself (default 600, in `parallel_run.rb` 900) |
| `MERCURY_RUN` | no | Run name shown on the Builds page (default: a name with a timestamp) |
| `MERCURY_PROJECT` | no | Name of the project you are running; shown next to the run's owner on the Builds page |
| `CI_JOB_URL` | no | Address of the CI job; the run's own page on Builds gets an **Open CI run** button for it |
| `MERCURY_HOLD_SECONDS` | no | Seconds that `single_run.rb` and `parallel_run.rb` wait where your tests will run (default 30) |
| `APPIUM_URL` | no | Appium server address in the `settings_test_*` scenarios, which use `appium_session.rb` (default `http://127.0.0.1:4723`, Appium on this machine; for Mercury's Appium `http://YOUR_DOMAIN/appium`; for your own Appium on another machine `http://APPIUM_HOST:4723`) |
| `MERCURY_ADB_SSH` | no | Only for Android with your own Appium on another machine: `appium_session.rb` runs `adb connect` on that machine over SSH, e.g. `user@APPIUM_HOST`. Without it the script only prints a warning and expects the connection to be ready there. Not needed with Mercury's Appium |

`single_run.rb` and `parallel_run.rb` are connection skeletons: they do not open
an Appium session with `APPIUM_URL`, and on Android they run `adb connect` on this
machine, whose ADB key must be registered under **Settings → Keys → ADB keys**.
For an end-to-end test with Appium use the pattern of the `settings_test_*`
scenarios, which use `appium_session.rb`.

### Workflow

#### High-level overview

```
┌────────────────────────────────────────┐
│  CI runner / laptop                    │
│  (your test machine)                   │
│                                        │
│  1. the Ruby script starts             │
│  2. reserves a device (Mercury API)    │
│  3. connects it (adb or WDA)           │
│  4. opens the Appium session           │  ← Mercury's Appium or your own
│  5. runs the tests                     │
│  6. releases the device (Mercury API)  │
└──────┬─────────────────────────────────┘
       │
       │ HTTP(S)
       ▼
┌────────────────────────────────────────┐
│  Mercury farm                          │
│  (device broker)                       │
│                                        │
│  • Reserve group (API call)            │
│  • Watch on the Builds page            │
│  • Release group (API call)            │
└──────┬─────────────────────────────────┘
       │
       │ adb (Android) / WDA (iOS)
       ▼
┌────────────────────────────────────────┐
│  Real Android/iOS devices              │
│  (on USB or network)                   │
│                                        │
│  Connected to a provider               │
│  (mercury-provider,                    │
│   mercury-ios-provider)                │
└────────────────────────────────────────┘
```

#### Step by step — single run

This is what the `settings_test_*` scenarios do. `single_run.rb` leaves the Appium
session of step 3 and the tests of step 4 to you.

```
┌─────────────────────────────────────────────────────────┐
│ settings_test_pass.rb starts                            │
│ (on a CI runner or a laptop)                            │
└────────────────────────────┬────────────────────────────┘
                             ↓
1️⃣  RESERVE — reserve a device
    ┌────────────────────────────────────────────────────┐
    │ GET /api/v1/autotests?run=my-run&type=android...   │
    │ → Mercury                                          │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • picks a free device (filter)
                    • creates the group
                    • shows the run as "Running" on Builds
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ Answer: group_id + devices[]                       │
    │ (closes after 600 s without use, the default)      │
    └────────────────────────┬───────────────────────────┘
                             ↓
2️⃣  USE_DEVICE — put the device in automation mode
    ┌────────────────────────────────────────────────────┐
    │ POST /api/v1/autotests/useDevice                   │
    │ body: { serial: "R58M42ABCDE" }                    │
    │ → Mercury                                          │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • takes the device for you
                    • prepares the remote connect URL
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ Answer: remoteConnectUrl = 192.168.1.20:12010      │
    │ (Android) or the WDA URL (iOS)                     │
    └────────────────────────┬───────────────────────────┘
                             ↓
3️⃣  CONNECT & APPIUM — open the Appium session

    ▶ TOPOLOGY A (Mercury's Appium — recommended)
    ┌────────────────────────────────────────────────────┐
    │ Open the Appium session:                           │
    │  url: http://YOUR_DOMAIN/appium                    │
    │  platformName: 'Android'                           │
    │  udid: '192.168.1.20:12010'  (remoteConnectUrl)    │
    │  automationName: 'UiAutomator2'                    │
    │                                                    │
    │ Mercury's Appium runs adb connect on the farm;     │
    │ the runner needs neither Appium nor adb            │
    └────────────────────────┬───────────────────────────┘
                             ↓
                 Mercury's Appium ↔ device

    ▶ TOPOLOGY B (Appium on the test runner)
    ┌────────────────────────────────────────────────────┐
    │ bash: adb connect 192.168.1.20:12010               │
    │       (runs on the runner)                         │
    │                                                    │
    │ Open the Appium session:                           │
    │  url: http://127.0.0.1:4723                        │
    │  platformName: 'Android'                           │
    │  udid: '192.168.1.20:12010'  (from adb connect)    │
    │  automationName: 'UiAutomator2'                    │
    └────────────────────────┬───────────────────────────┘
                             ↓
               Appium on the runner ↔ device
                             ↓
4️⃣  RUN THE TESTS
    ┌────────────────────────────────────────────────────┐
    │ driver.current_activity                            │
    │ driver.find_element(:id, "...").click              │
    │ ... the tests run ...                              │
    │                                                    │
    │ WATCH THEM LIVE on the Builds page                 │
    │ (video stream of the device screen)                │
    └────────────────────────┬───────────────────────────┘
                             ↓
5️⃣  RELEASE — release the device
    ┌────────────────────────────────────────────────────┐
    │ DELETE /api/v1/autotests?group=GROUP_ID            │
    │        &result=passed                              │
    │ → Mercury                                          │
    │ (in the ensure block → runs in every case!)        │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • releases the device
                    • closes the group
                    • shows "Passed" or "Failed" on Builds
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ The run is over — it stays on Builds as history    │
    └────────────────────────────────────────────────────┘
```

#### Parallel run — what is different?

Differences in `parallel_run.rb`:

1. **Reserve**: `amount=2` (single run: `amount=1`)
   ```
   GET /api/v1/autotests?run=...&amount=2&need_amount=true
   → Answer: group_id + 2 devices
   ```

2. **Use device**: a separate call for every device, each in its own thread
   ```
   Thread 1: POST /api/v1/autotests/useDevice (serial A)
   Thread 2: POST /api/v1/autotests/useDevice (serial B)
   → Parallel HTTP requests
   ```

3. **adb connect**: once per thread
   ```
   Thread 1: adb connect REMOTE_A
   Thread 2: adb connect REMOTE_B
   → Parallel commands
   ```

   On Android this command is needed on the machine where Appium runs. With
   Mercury's Appium (`APPIUM_URL=http://YOUR_DOMAIN/appium`) this step is not
   needed; Mercury runs `adb connect`. In that case remove the
   `MercuryClient.adb_connect` line from the script.

4. **Appium session**: one per thread; add it where the script waits for `MERCURY_HOLD_SECONDS`
   ```
   Thread 1: driver_A = Appium::Core.for(caps: CAPS_A, appium_lib: {server_url: APPIUM_URL}).start_driver
   Thread 2: driver_B = Appium::Core.for(caps: CAPS_B, appium_lib: {server_url: APPIUM_URL}).start_driver
   → Android: CAPS_A has 'appium:udid' => REMOTE_A, CAPS_B has 'appium:udid' => REMOTE_B
   → The tests run in parallel
   ```

5. **Release**: one call for the group — all devices are released
   ```
   DELETE /api/v1/autotests?group=GROUP_ID&result=passed
   → All devices are free
   ```

#### What Appium does

| Topic | Appium's part | Mercury's part |
|------|---|---|
| **Device connection** | Sends commands to the device over the WebDriver protocol | Makes the devices reachable over the network (adb/WDA) |
| **adb connect** | Runs on the Appium machine → remote:port address | Provides the address (`remoteConnectUrl` in the API answer) |
| **WDA (iOS)** | We pass it the WDA URL | Makes the WDA server reachable from other machines |
| **Test execution** | Translates the test's commands for the device | Not involved (comes back after the test) |
| **Lifecycle** | Starts when the test starts, quits at its end | The group is created when you reserve and deleted on release |

#### Commands of a real run

**Topology A: Mercury's Appium (recommended).** Mercury's Appium runs `adb connect`;
`MERCURY_ADB_SSH` is not needed.

```bash
export MERCURY_BASE_URL=http://farm.example.com
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
export APPIUM_URL=http://farm.example.com/appium
ruby settings_test_pass.rb
```

Example output:

```text
Reserved / Ayrıldı: R58M42ABCDE (Pixel 6 / 13) — group=abc-group-123
remoteConnectUrl: 192.168.1.20:12010
Settings opened / Ayarlar açıldı
Tapped 'Connected devices' / 'Connected devices' tıklandı
Page verified / Sayfa doğrulandı

✅ TEST PASSED / TEST BAŞARILI
Released group / Grup bırakıldı: abc-group-123
```

**Topology B: Appium on this machine.** Register this machine's `~/.android/adbkey.pub`
under **Settings → Keys → ADB keys** first. Then start Appium in the background; its
UiAutomator2/XCUITest driver must be installed:

```bash
appium --address 127.0.0.1 --port 4723 &
```

Run the test; the script runs `adb connect` on this machine:

```bash
export MERCURY_BASE_URL=http://farm.example.com
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
export APPIUM_URL=http://127.0.0.1:4723
ruby settings_test_pass.rb
```

In short:

1. `reserve` → the group is created and the run shows as `Running` on the **Builds** page (keep the `group_id` from the answer)
2. `use_device(serial)` → `remoteConnectUrl` (Android: `adb connect`, iOS: `appium:webDriverAgentUrl`)
3. Run your tests with Appium (`adb connect` must run **on the machine where Appium runs**; Mercury's Appium does it itself)
4. `release(group_id, result: 'passed')` (or `'failed'`) → always in `ensure`; the run becomes `Passed` or `Failed`

If you report neither `result` nor scenarios, the run becomes `Finished`. That only
says that the reservation closed, not that the test passed. The pass/fail result
comes from the exit code of the script and its assertions.

---

## Türkçe

Cihaz ayırmak ve bırakmak için ek gem gerekmez: istemci ve koşum script'leri
yalnızca Ruby stdlib (`net/http`) ile çalışır.
[Appium test senaryoları](#örnek-appium-test-senaryoları) tek bir gem ister.
Detaylı API dokümanı: [docs/automation-api.md](../../docs/automation-api.md#türkçe)

| Dosya | Ne için? |
| --- | --- |
| [mercury_client.rb](./mercury_client.rb) | Ortak istemci: `reserve` / `use_device` / `release` |
| [single_run.rb](./single_run.rb) | **Tekli koşum** — 1 cihaz ayır, bağlan, test koştur, bırak |
| [parallel_run.rb](./parallel_run.rb) | **Çoklu (paralel) koşum** — N cihazı tek grupta ayır, thread'lerle paralel koştur |
| [appium_session.rb](./appium_session.rb) | Örnek testler için yardımcı: ayır + Appium session aç + her durumda bırak |
| [settings_test_pass.rb](./settings_test_pass.rb) | **✅ Başarılı senaryo** — Ayarlar'ı aç, bir alt sayfasına gir, doğrula, PASS ile bitir |
| [settings_test_fail.rb](./settings_test_fail.rb) | **❌ Başarısız senaryo** — olmayan menüyü arar, FAIL (exit 1) ama cihaz yine bırakılır |
| [test_mercury_client.rb](./test_mercury_client.rb) | Yerel kontrat testi: istemci + tekli/paralel script akışları (cihaz gerekmez) |

### Hızlı başlangıç

```bash
export MERCURY_BASE_URL=http://YOUR_DOMAIN
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
```

- `MERCURY_BASE_URL`, Mercury'nin adresidir, tarayıcıdaki `/#/` olmadan. `http://`
  yaz: Ruby, Mercury'nin self-signed sertifikasını reddeder.
- `MERCURY_TOKEN`, **Settings → Keys → Access tokens** altında oluşturduğun
  token'dır.
- `MERCURY_TYPE`, `android` veya `ios` olur. Tek platformlu koşularda mutlaka ver.

Tekli koşum:

```bash
ruby single_run.rb
```

İki cihazla çoklu koşum:

```bash
MERCURY_AMOUNT=2 ruby parallel_run.rb
```

Yerel kontrat testi için Mercury deploy'u veya cihaz gerekmez:

```bash
ruby test_mercury_client.rb
```

### Örnek Appium test senaryoları

Gerçek Appium session'ıyla uçtan uca iki hazır senaryo. Ruby 3.1 veya üstü
(`ruby --version`) ve tek bir gem gerekir:

```bash
gem install appium_lib_core
```

Hızlı başlangıçtaki üç değere ek olarak Appium sunucusunun adresini ver. Bu,
Mercury'nin Appium'udur; kendi Appium'un gerekmez:

```bash
export APPIUM_URL=http://YOUR_DOMAIN/appium
```

✅ Başarılı senaryo (exit 0):

```bash
ruby settings_test_pass.rb
```

❌ Başarısız senaryo (exit 1):

```bash
ruby settings_test_fail.rb
```

- **Pass senaryosu**: Ayarlar uygulamasını açar; iOS'ta "General/Genel" hücresine tıklayıp ekranı doğrular, Android'de listenin ikinci satırına tıklayıp sayfasının açıldığını doğrular.
- **Fail senaryosu**: Ayarlar'ı açtıktan sonra kasıtlı olarak var olmayan bir menü öğesi arar; `NoSuchElementError` ile düşer, script `exit 1` ile biter (CI kırmızı), ama cihaz `ensure` bloğu sayesinde **yine de bırakılır** ve Builds'de koşum kapanır.
- İki test de rezervasyon/bırakma işini [appium_session.rb](./appium_session.rb) yardımcısına bırakır — kendi testlerini yazarken aynı kalıbı kopyalayabilirsin.
- Tüm örnekler release sırasında sonucu otomatik raporlar (`result=passed|failed`); Builds sayfasında koşumun durumu `Passed` (*Geçti*) ya da `Failed` (*Başarısız*) olur.
- `appium_session.rb` ayrıca koşumun senaryosunu `PUT /api/v1/builds/{id}/scenarios` ile raporlar — Builds'de koşuma tıklayınca senaryo listesi açılır. Çok senaryolu projelerde (örn. Cucumber) tüm senaryoları aynı endpoint'e tek listede gönder: `client.report_scenarios(group_id, [{name:, status:, durationSec:, error:}, ...])`.
- iOS'ta Mercury'nin döndürdüğü `remoteConnectUrl` şemasızsa (`HOST:PORT`) yardımcı bunu Appium için otomatik olarak `http://HOST:PORT` biçimine getirir; WDA adresini elle vermen gerekmez.

### Ortam değişkenleri

| Değişken | Zorunlu | Açıklama |
| --- | --- | --- |
| `MERCURY_BASE_URL` | evet | Farm adresi, örn. `http://YOUR_DOMAIN`; `https://` ile Ruby self-signed sertifikayı reddeder |
| `MERCURY_TOKEN` | evet | Access token (**koda yazma**, secret olarak sakla) |
| `MERCURY_TYPE` | önerilir | `android` veya `ios`. Verilmezse `single_run.rb` ve `parallel_run.rb` boştaki herhangi bir cihazı alıp platformu cihaz bilgisinden algılar; `settings_test_*` Android cihaz ayırır |
| `MERCURY_SERIALS` | hayır | Belirli cihazlar için virgüllü serial listesi; filtrelerden önceliklidir. Tek cihazla çalışan script'ler ilk serial'ı kullanır |
| `MERCURY_AMOUNT` | hayır | Cihaz sayısı (`parallel_run.rb`, varsayılan 2; admin olmayanlar en fazla 2) |
| `MERCURY_TIMEOUT` | hayır | Kullanılmayan koşumun kendiliğinden kapanacağı süre, sn (varsayılan 600, `parallel_run.rb`'de 900) |
| `MERCURY_RUN` | hayır | Builds sayfasında görünen koşum adı (varsayılan: zaman damgalı) |
| `MERCURY_PROJECT` | hayır | Koştuğun projenin adı; Builds sayfasında koşumun sahibinin yanında görünür |
| `CI_JOB_URL` | hayır | CI job'ının adresi; koşumun Builds'deki kendi sayfasında bu adresi açan **Open CI run** düğmesi çıkar |
| `MERCURY_HOLD_SECONDS` | hayır | `single_run.rb` ve `parallel_run.rb`'nin, senin testlerinin koşacağı yerde beklediği süre, sn (varsayılan 30) |
| `APPIUM_URL` | hayır | `appium_session.rb` tabanlı `settings_test_*` senaryolarında Appium server adresi (varsayılan `http://127.0.0.1:4723`, bu makinedeki Appium; Mercury'nin Appium'u için `http://YOUR_DOMAIN/appium`; başka bir makinede kendi kurduğun Appium için `http://APPIUM_HOST:4723`) |
| `MERCURY_ADB_SSH` | hayır | Yalnızca Android'de, kendi Appium'un başka bir makinedeyse: `appium_session.rb` `adb connect`'i o makinede SSH ile çalıştırır, örn. `user@APPIUM_HOST`. Verilmezse script yalnızca uyarı basar ve bağlantının orada hazır olduğunu varsayar. Mercury'nin Appium'unda gerekmez |

`single_run.rb` ve `parallel_run.rb` bağlantı iskeletleridir: `APPIUM_URL` ile
Appium session açmazlar ve Android'de `adb connect`'i bu makinede çalıştırırlar;
makinenin ADB anahtarı **Settings → Keys → ADB keys** altında kayıtlı olmalıdır.
Appium ile uçtan uca test için `appium_session.rb` kullanan `settings_test_*`
kalıbını kullan.

### Akış / Workflow

#### Genel Mimari (High Level)

```
┌────────────────────────────────────────┐
│  CI runner / laptop                    │
│  (test makinen)                        │
│                                        │
│  1. Ruby script'i başlar               │
│  2. cihazı ayırır (Mercury API)        │
│  3. cihazı bağlar (adb veya WDA)       │
│  4. Appium session'ı açar              │  ← Mercury'nin Appium'u veya kendi Appium'un
│  5. testleri koşturur                  │
│  6. cihazı bırakır (Mercury API)       │
└──────┬─────────────────────────────────┘
       │
       │ HTTP(S)
       ▼
┌────────────────────────────────────────┐
│  Mercury farm                          │
│  (cihaz broker'ı)                      │
│                                        │
│  • Grup ayırma (API çağrısı)           │
│  • Builds sayfasında izleme            │
│  • Grup bırakma (API çağrısı)          │
└──────┬─────────────────────────────────┘
       │
       │ adb (Android) / WDA (iOS)
       ▼
┌────────────────────────────────────────┐
│  Gerçek Android/iOS cihazlar           │
│  (USB veya ağ üzerinden)               │
│                                        │
│  Bir provider'a bağlı                  │
│  (mercury-provider,                    │
│   mercury-ios-provider)                │
└────────────────────────────────────────┘
```

#### Adım Adım Akış (Step-by-Step) — Tekli Koşum

`settings_test_*` senaryoları bu adımları izler. `single_run.rb`, 3. adımdaki
Appium session'ını ve 4. adımdaki testleri sana bırakır.

```
┌─────────────────────────────────────────────────────────┐
│ settings_test_pass.rb çalışmaya başlıyor                │
│ (CI runner veya laptop'ta)                              │
└────────────────────────────┬────────────────────────────┘
                             ↓
1️⃣  RESERVE — Cihaz Ayır
    ┌────────────────────────────────────────────────────┐
    │ GET /api/v1/autotests?run=my-run&type=android...   │
    │ → Mercury                                          │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • Cihaz pool'undan seç (filtre)
                    • Grubu oluştur
                    • Builds sayfasında "Running" (Çalışıyor) göster
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ Yanıt: group_id + devices[]                        │
    │ (varsayılan 600 sn kullanılmazsa kapanır)          │
    └────────────────────────┬───────────────────────────┘
                             ↓
2️⃣  USE_DEVICE — Cihazı Automation Moduna Al
    ┌────────────────────────────────────────────────────┐
    │ POST /api/v1/autotests/useDevice                   │
    │ body: { serial: "R58M42ABCDE" }                    │
    │ → Mercury                                          │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • Cihaz ownership'i al
                    • Remote connect URL hazırla
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ Yanıt: remoteConnectUrl = 192.168.1.20:12010       │
    │ (Android) veya WDA URL'si (iOS)                    │
    └────────────────────────┬───────────────────────────┘
                             ↓
3️⃣  CONNECT & APPIUM — Appium Session'ını Aç

    ▶ TOPOLOJİ A (Mercury'nin Appium'u — önerilen)
    ┌────────────────────────────────────────────────────┐
    │ Appium session açıyoruz:                           │
    │  url: http://YOUR_DOMAIN/appium                    │
    │  platformName: 'Android'                           │
    │  udid: '192.168.1.20:12010'  (remoteConnectUrl)    │
    │  automationName: 'UiAutomator2'                    │
    │                                                    │
    │ adb connect'i Mercury'nin Appium'u farm'da yapar;  │
    │ runner'da Appium ve adb gerekmez                   │
    └────────────────────────┬───────────────────────────┘
                             ↓
               Mercury'nin Appium'u ↔ cihaz

    ▶ TOPOLOJİ B (Appium test makinesinde)
    ┌────────────────────────────────────────────────────┐
    │ bash: adb connect 192.168.1.20:12010               │
    │       (runner makinesinde çalışıyor)               │
    │                                                    │
    │ Appium session açıyoruz:                           │
    │  url: http://127.0.0.1:4723                        │
    │  platformName: 'Android'                           │
    │  udid: '192.168.1.20:12010'  (adb connect'teki)    │
    │  automationName: 'UiAutomator2'                    │
    └────────────────────────┬───────────────────────────┘
                             ↓
                Runner'daki Appium ↔ cihaz
                             ↓
4️⃣  TEST KOŞTUR
    ┌────────────────────────────────────────────────────┐
    │ driver.current_activity                            │
    │ driver.find_element(:id, "...").click              │
    │ ... testler koşuyor ...                            │
    │                                                    │
    │ Builds sayfasında CANLI İZLEYEBİLİRSİN             │
    │ (cihaz ekranının video akışıyla)                   │
    └────────────────────────┬───────────────────────────┘
                             ↓
5️⃣  RELEASE — Cihaz Bırak
    ┌────────────────────────────────────────────────────┐
    │ DELETE /api/v1/autotests?group=GROUP_ID            │
    │        &result=passed                              │
    │ → Mercury                                          │
    │ (ensure bloğu içinde → her durumda çalışır!)       │
    └────────────────────────┬───────────────────────────┘
                             ↓
                      Mercury API:
                    • Cihazı serbest bırak
                    • Grubu kapat
                    • Builds'de "Passed" (Geçti) veya "Failed" (Başarısız) göster
                             ↓
    ┌────────────────────────────────────────────────────┐
    │ Koşum tamamlandı — Builds'de geçmiş olarak kalır   │
    └────────────────────────────────────────────────────┘
```

#### Çoklu (Paralel) Koşum — Fark Nedir?

`parallel_run.rb` ile farklılıklar:

1. **Reserve**: `amount=2` (vs tekli `amount=1`)
   ```
   GET /api/v1/autotests?run=...&amount=2&need_amount=true
   → Yanıt: group_id + 2 device
   ```

2. **Use Device**: Her cihaz için ayrı çağrı + Thread
   ```
   Thread 1: POST /api/v1/autotests/useDevice (serial A)
   Thread 2: POST /api/v1/autotests/useDevice (serial B)
   → Paralel HTTP istekleri
   ```

3. **adb connect**: Thread başına bir defa
   ```
   Thread 1: adb connect REMOTE_A
   Thread 2: adb connect REMOTE_B
   → Paralel komutlar
   ```

   Android'de bu komut Appium'un çalıştığı makinede gerekir. Mercury'nin
   Appium'unu (`APPIUM_URL=http://YOUR_DOMAIN/appium`) kullanırken bu adım
   gerekmez; `adb connect`'i Mercury yapar. O durumda script'teki
   `MercuryClient.adb_connect` satırını kaldır.

4. **Appium Session**: Her thread'de kendi session'ı; script'in `MERCURY_HOLD_SECONDS` kadar beklediği yere ekle
   ```
   Thread 1: driver_A = Appium::Core.for(caps: CAPS_A, appium_lib: {server_url: APPIUM_URL}).start_driver
   Thread 2: driver_B = Appium::Core.for(caps: CAPS_B, appium_lib: {server_url: APPIUM_URL}).start_driver
   → Android: CAPS_A içinde 'appium:udid' => REMOTE_A, CAPS_B içinde 'appium:udid' => REMOTE_B
   → Testler paralel koşuyor
   ```

5. **Release**: Grup tek çağrıyla — tüm cihazlar bırakılır
   ```
   DELETE /api/v1/autotests?group=GROUP_ID&result=passed
   → Tüm cihazlar serbest
   ```

#### Appium'un Rolü

| Konu | Appium'un rolü | Mercury'nin rolü |
|------|---|---|
| **Cihaz bağlantısı** | Cihaza WebDriver protocol üstünden komut gönderiyor | Cihazları ağda erişilebilir hale getiriyor (adb/WDA) |
| **adb connect** | Appium'un makinesinde çalıştırılıyor → remote:port adresi | Adres sağlıyor (API yanıtında `remoteConnectUrl`) |
| **WDA (iOS)** | Appium'a WDA URL'sini geçiyoruz | WDA sunucusuna diğer makinelerden erişim sağlıyor |
| **Test yürütme** | Appium testlerin komutlarını cihaza çeviriyor | İlgilenmez (test'ten sonra dönüyor) |
| **Lifecycle** | Test başında start, sonunda quit | Grup rezervasyon başında oluşur, release'te silinir |

#### Gerçek Komut Örneği

**Topoloji A: Mercury'nin Appium'u (önerilen).** `adb connect`'i Mercury'nin Appium'u
yapar; `MERCURY_ADB_SSH` gerekmez.

```bash
export MERCURY_BASE_URL=http://farm.example.com
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
export APPIUM_URL=http://farm.example.com/appium
ruby settings_test_pass.rb
```

Çıktı örneği:

```text
Reserved / Ayrıldı: R58M42ABCDE (Pixel 6 / 13) — group=abc-group-123
remoteConnectUrl: 192.168.1.20:12010
Settings opened / Ayarlar açıldı
Tapped 'Connected devices' / 'Connected devices' tıklandı
Page verified / Sayfa doğrulandı

✅ TEST PASSED / TEST BAŞARILI
Released group / Grup bırakıldı: abc-group-123
```

**Topoloji B: Appium bu makinede.** Önce bu makinenin `~/.android/adbkey.pub` anahtarını
**Settings → Keys → ADB keys** altına kaydet. Sonra Appium'u arka planda başlat;
UiAutomator2/XCUITest sürücüsü kurulu olmalı:

```bash
appium --address 127.0.0.1 --port 4723 &
```

Testi koştur; `adb connect`'i script bu makinede yapar:

```bash
export MERCURY_BASE_URL=http://farm.example.com
export MERCURY_TOKEN=YOUR_TOKEN
export MERCURY_TYPE=android
export APPIUM_URL=http://127.0.0.1:4723
ruby settings_test_pass.rb
```

Özetle:

1. `reserve` → grup oluşur, koşum **Builds** sayfasında `Running` (*Çalışıyor*) görünür (yanıttaki `group_id`'yi sakla)
2. `use_device(serial)` → `remoteConnectUrl` (Android: `adb connect`, iOS: `appium:webDriverAgentUrl`)
3. Testlerini Appium ile koştur (`adb connect` **Appium'un çalıştığı makinede** yapılmalı; Mercury'nin Appium'u bunu kendisi yapar)
4. `release(group_id, result: 'passed')` (ya da `'failed'`) → her zaman `ensure` içinde; koşum `Passed` (*Geçti*) ya da `Failed` (*Başarısız*) olur

Ne `result` ne de senaryo raporlarsan koşum `Finished` (*Tamamlandı*) olur. Bu
yalnızca rezervasyonun kapandığını gösterir; testin geçtiği anlamına gelmez.
Pass/fail sonucu script'in exit code'u ve assertion'lardan gelir.
