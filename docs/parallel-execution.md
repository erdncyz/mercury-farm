# Parallel Execution (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

This guide explains how to run tests in parallel on Mercury for Android and iOS.

---

## English

## 1) What parallel means in Mercury

- Parallel execution = reserving multiple devices at once and running separate test workers.
- Device reservation is done with the Automation API (`/api/v1/autotests`).
- Real capacity depends on provider port ranges and host USB/CPU limits.
- Ready-to-run Ruby scripts: [examples/automation-ruby/parallel_run.rb](../examples/automation-ruby/parallel_run.rb) (multi-device) and [examples/automation-ruby/single_run.rb](../examples/automation-ruby/single_run.rb) (single device).

---

## 2) Android parallel model

The Android provider uses a port range (`min-port` / `max-port`).
In this project, compose uses:

- `12010-12100`

File:

- [docker-compose-macos.yaml](./../docker-compose-macos.yaml)

Practical meaning:

- More range -> more potential concurrent device workers.
- Each extra parallel device consumes more USB, CPU, memory, and network.

---

## 3) iOS parallel model (single host)

The iOS provider on the host uses three pools:

- `IOS_PORT_RANGE_MIN/MAX`
- `IOS_WDA_RANGE_MIN/MAX`
- `IOS_SCREEN_WS_RANGE_MIN/MAX`

File:

- [scripts/start-ios-provider.sh](./../scripts/start-ios-provider.sh)

The effective max parallelism is limited by the smallest pool.

---

## 4) iOS sharding (multiple providers on one host)

One provider serves all iPhones, iPads, simulators and Apple TVs of a Mac, so
parallel runs do not need a second one.

[scripts/start-ios-provider.sh](./../scripts/start-ios-provider.sh) knows two
variables for an additional provider:

- `IOS_PROVIDER_SHARD` (0, 1, 2, …) gives the provider its own name
  (`mercury-ios-provider-1`) and its own block of ports.
- `IOS_PORT_STRIDE` (default `1000`) is the distance between these blocks.

They neither start a second provider nor divide the devices:

- The provider that `mercury ios-auto` installs is shard 0. In `variables.env`
  the variables only change its name and ports; with a shard number above 0, it
  also leaves out the Apple TVs.
- `mercury ios` runs only once at a time; while one runs, a second one is refused.
- Every provider takes all devices it finds, unless it has its own `IOS_SERIALS`.

---

## 5) Parallel reservation via API

Reserve N devices:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?amount=4&timeout=900&run=ci-parallel-001&type=android&need_amount=true"
```

`amount=4` requires an admin token; regular users are limited to 2 devices per
run. `timeout` must be between `60` and `10800` seconds.

To pin exact devices, use `serials`. It takes precedence over `amount`, `type`,
and the other filters, and all listed devices must be free:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?timeout=900&run=ci-parallel-001&serials=SERIAL_A,SERIAL_B"
```

The response contains:

- `group.id`
- `group.devices[]` list

You can then:

- assign one test worker per device serial,
- call `POST /api/v1/autotests/useDevice` per worker/device to get `remoteConnectUrl`.

All devices reserved in one call belong to a single run named by the `run`
parameter. That run appears on the **Builds** page; while it is `Running`, its
card at the top has one chip per device, and a chip with a camera icon opens that
device's live screen.
Use a unique name per pipeline execution (for example `ci-parallel-${BUILD_NUMBER}`)
and add `runUrl` to link back to the CI job.

Connection rules per worker:

- **Android:** with Mercury's Appium (`http://YOUR_DOMAIN/appium`, [Topology A](./automation-api.md#where-to-run-appium-two-topologies)) pass `remoteConnectUrl` as `appium:udid`; it runs `adb connect` itself and needs no ADB key. With your own Appium, run `adb connect <remoteConnectUrl>` on the same machine as the Appium server and register that host's ADB public key in **Settings → Keys → ADB keys**. If your Appium runs on another machine, use SSH (the Ruby helper supports `MERCURY_ADB_SSH=user@APPIUM_HOST`) or prepare the connection on that host before the session.
- **iOS:** if `remoteConnectUrl` is bare `HOST:PORT`, convert it to `http://HOST:PORT` before assigning `appium:webDriverAgentUrl`. The Ruby helper does this automatically.

Reference:

- [automation-api.md](./automation-api.md)

---

## 6) Recommended worker strategy

1. Reserve all required devices in one call (`amount=N`).
2. Split returned device serials across CI workers.
3. Each worker:
   - `useDevice` for its serial
   - prepares Android ADB on the Appium host (only with your own Appium), or the normalized iOS WDA URL
   - runs its Appium test session
4. Always release the group in `finally`:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID"
```

The Builds record becoming `Finished` means the reservation closed (explicit
release or timeout); it does not mean every worker passed. Use worker/test exit
codes and assertions as the pass/fail source of truth.

---

## 7) Stability checklist for high parallelism

- Use powered USB hubs (especially 8+ devices).
- Keep the iOS provider on the host healthy (`start-ios-provider.sh` / LaunchAgent).
- Monitor:
  - `mercury-provider`
  - `mercury-websocket`
  - iOS provider logs (`~/.mercury-farm-runtime/ios-provider.launchd.out.log` and `.err.log`)
- Increase timeout values gradually, not all at once.
- Start with a low parallel count (2-4), then ramp up.

---

## 8) CI matrix example (2-4 workers)

Example GitHub Actions matrix that runs tests in parallel workers.
Use the matrix size as your target parallelism.

```yaml
name: Mercury Parallel E2E

on:
  workflow_dispatch:
    inputs:
      workers:
        description: "Worker count (2-4)"
        required: true
        default: "2"

jobs:
  e2e:
    runs-on: macos-latest
    strategy:
      fail-fast: false
      matrix:
        worker: [1, 2, 3, 4]
    steps:
      - uses: actions/checkout@v4

      - name: Select active workers (2-4)
        id: gate
        shell: bash
        run: |
          W="${{ github.event.inputs.workers || '2' }}"
          if [ "${{ matrix.worker }}" -le "$W" ]; then
            echo "run=true" >> "$GITHUB_OUTPUT"
          else
            echo "run=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Reserve one device for this worker
        if: steps.gate.outputs.run == 'true'
        shell: bash
        env:
          MERCURY_BASE_URL: ${{ secrets.MERCURY_BASE_URL }}
          MERCURY_TOKEN: ${{ secrets.MERCURY_TOKEN }}
        run: |
          RESP="$(curl -sS -H "Authorization: Bearer $MERCURY_TOKEN" \
            "$MERCURY_BASE_URL/api/v1/autotests?amount=1&timeout=1200&run=gha-${{ github.run_id }}-w${{ matrix.worker }}&need_amount=true&type=android")"
          echo "$RESP" > reserve.json
          jq -e '.group.id' reserve.json > /dev/null || { cat reserve.json; exit 1; }
          GROUP_ID="$(jq -r '.group.id' reserve.json)"
          SERIAL="$(jq -r '.group.devices[0].serial' reserve.json)"
          echo "GROUP_ID=$GROUP_ID" >> "$GITHUB_ENV"
          echo "SERIAL=$SERIAL" >> "$GITHUB_ENV"

      - name: Enable remote connect
        if: steps.gate.outputs.run == 'true'
        shell: bash
        env:
          MERCURY_BASE_URL: ${{ secrets.MERCURY_BASE_URL }}
          MERCURY_TOKEN: ${{ secrets.MERCURY_TOKEN }}
        run: |
          RESP="$(curl -sS -X POST \
            -H "Authorization: Bearer $MERCURY_TOKEN" \
            -H "Content-Type: application/json" \
            -d "{\"serial\":\"$SERIAL\"}" \
            "$MERCURY_BASE_URL/api/v1/autotests/useDevice")"
          echo "$RESP" > use.json
          jq -e '.remoteConnectUrl' use.json > /dev/null || { cat use.json; exit 1; }
          REMOTE_URL="$(jq -r '.remoteConnectUrl' use.json)"
          echo "REMOTE_URL=$REMOTE_URL" >> "$GITHUB_ENV"

      - name: Run tests (example)
        if: steps.gate.outputs.run == 'true'
        shell: bash
        run: |
          echo "Worker ${{ matrix.worker }} using serial=$SERIAL remote=$REMOTE_URL"
          # Put your Appium test command here
          # Android + Mercury's Appium (Topology A, http://YOUR_DOMAIN/appium):
          # nothing to run here; pass "$REMOTE_URL" as appium:udid
          # Android + Appium on this runner (Topology B):
          # adb connect "$REMOTE_URL"
          # Android + your own Appium on another machine:
          # ssh "$MERCURY_ADB_SSH" "adb connect '$REMOTE_URL'"
          # With your own Appium, register that host's adbkey.pub in Mercury first.
          # npm run test:e2e -- --worker="${{ matrix.worker }}" --serial="$SERIAL"

      - name: Release group (always)
        if: always() && steps.gate.outputs.run == 'true'
        shell: bash
        env:
          MERCURY_BASE_URL: ${{ secrets.MERCURY_BASE_URL }}
          MERCURY_TOKEN: ${{ secrets.MERCURY_TOKEN }}
        run: |
          if [ -n "${GROUP_ID:-}" ] && [ "$GROUP_ID" != "null" ]; then
            curl -sS -X DELETE -H "Authorization: Bearer $MERCURY_TOKEN" \
              "$MERCURY_BASE_URL/api/v1/autotests?group=$GROUP_ID" || true
          fi
```

Notes:

- This example uses `jq` for JSON parsing.
- Use repo secrets for `MERCURY_BASE_URL` (`http://YOUR_DOMAIN`) and `MERCURY_TOKEN`.
- `macos-latest` runs on GitHub's own machines on the internet, which normally cannot reach Mercury inside your network. Use self-hosted runners in that network instead (`runs-on: self-hosted`), one per worker, because a runner takes one job at a time. Do not open Mercury to the internet for this.
- For your own Android Appium on another machine, store the SSH target as `MERCURY_ADB_SSH`; the shown SSH automation is not built into the Java or Playwright examples.
- You can split by platform (`android` / `ios`) with separate jobs.

---

## Türkçe

## 1) Mercury’de paralel ne demek?

- Paralel koşum = aynı anda birden fazla cihaz ayırıp her cihazı ayrı worker’da çalıştırmak.
- Cihaz ayırma Automation API ile yapılır (`/api/v1/autotests`).
- Gerçek kapasite port aralıkları + host USB/CPU limitlerine bağlıdır.
- Hazır Ruby script'leri: [examples/automation-ruby/parallel_run.rb](../examples/automation-ruby/parallel_run.rb) (çoklu cihaz) ve [examples/automation-ruby/single_run.rb](../examples/automation-ruby/single_run.rb) (tek cihaz).

---

## 2) Android paralel modeli

Android provider port aralığı kullanır (`min-port` / `max-port`).
Bu projede compose tarafında:

- `12010-12100`

Dosya:

- [docker-compose-macos.yaml](./../docker-compose-macos.yaml)

Anlamı:

- Aralık arttıkça teorik eşzamanlı worker sayısı artar.
- Her ek cihaz USB, CPU, RAM ve ağ yükünü artırır.

---

## 3) iOS paralel modeli (tek host)

Host üzerindeki iOS provider üç havuz kullanır:

- `IOS_PORT_RANGE_MIN/MAX`
- `IOS_WDA_RANGE_MIN/MAX`
- `IOS_SCREEN_WS_RANGE_MIN/MAX`

Dosya:

- [scripts/start-ios-provider.sh](./../scripts/start-ios-provider.sh)

Gerçek maksimum paralellik en küçük havuz tarafından sınırlanır.

---

## 4) iOS sharding (aynı hostta çoklu provider)

Bir Mac'teki bütün iPhone, iPad, simülatör ve Apple TV'leri tek provider sunar;
paralel koşum için ikincisine gerek yoktur.

[scripts/start-ios-provider.sh](./../scripts/start-ios-provider.sh), ek bir
provider için iki değişken tanır:

- `IOS_PROVIDER_SHARD` (0, 1, 2, …), provider'a kendi adını
  (`mercury-ios-provider-1`) ve kendi port bloğunu verir.
- `IOS_PORT_STRIDE` (varsayılan `1000`), bu bloklar arasındaki farktır.

Bu değişkenler ikinci bir provider başlatmaz, cihazları da bölmez:

- `mercury ios-auto`'nun kurduğu provider shard 0'dır. `variables.env` içindeki
  değişkenler yalnızca onun adını ve portlarını değiştirir; ancak shard numarası
  0'dan büyükse provider Apple TV'leri almaz.
- `mercury ios` aynı anda yalnızca bir kez çalışır; biri çalışırken ikincisi
  reddedilir.
- Her provider, kendi `IOS_SERIALS` listesi yoksa bulduğu bütün cihazları alır.

---

## 5) API ile paralel cihaz ayırma

N cihaz ayırma:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?amount=4&timeout=900&run=ci-parallel-001&type=android&need_amount=true"
```

`amount=4` için admin token gerekir; normal kullanıcılar koşum başına en fazla 2
cihaz alabilir. `timeout`, `60..10800` saniye aralığında olmalıdır.

Belirli cihazları ayırmak için `serials` kullan. Bu parametre `amount`,
`type` ve diğer filtrelerden önceliklidir; listedeki tüm cihazlar boşta olmalıdır:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?timeout=900&run=ci-parallel-001&serials=SERIAL_A,SERIAL_B"
```

Yanıt:

- `group.id`
- `group.devices[]`

Sonra:

- her worker kendi serial’ı için `POST /api/v1/autotests/useDevice` çağırır,
- `remoteConnectUrl` ile Appium bağlanır.

Tek çağrıda ayrılan tüm cihazlar, `run` parametresiyle adlandırılan tek bir
koşuma aittir. Bu koşum **Builds** sayfasında görünür; `Running` (*Çalışıyor*)
durumundayken sayfanın üstündeki kartında her cihaz için bir chip bulunur, kamera
ikonlu chip o cihazın canlı ekranını açar. Her pipeline koşusu için benzersiz
bir isim kullan (örn. `ci-parallel-${BUILD_NUMBER}`) ve CI job'ına dönmek için
`runUrl` ekle.

Worker başına bağlantı kuralları:

- **Android:** Mercury'nin Appium'unda (`http://YOUR_DOMAIN/appium`, [Topoloji A](./automation-api.md#appium-nerede-çalıştırılır-iki-topoloji)) `remoteConnectUrl`'i `appium:udid` olarak ver; `adb connect`'i kendisi yapar, ADB anahtarı da gerekmez. Kendi Appium'unda `adb connect <remoteConnectUrl>` komutunu Appium sunucusuyla aynı makinede çalıştır ve o hostun ADB public key'ini **Settings → Keys → ADB keys** altında kaydet. Appium'un başka bir makinedeyse SSH kullan (Ruby yardımcısı bunun için `MERCURY_ADB_SSH=user@APPIUM_HOST` değişkenini tanır) veya session öncesi bağlantıyı o hostta hazırla.
- **iOS:** `remoteConnectUrl` çıplak `HOST:PORT` ise `appium:webDriverAgentUrl` vermeden önce `http://HOST:PORT` biçimine getir. Ruby yardımcısı bunu otomatik yapar.

Referans:

- [automation-api.md](./automation-api.md#türkçe)

---

## 6) Önerilen worker stratejisi

1. Tek çağrıda `amount=N` ile cihazları ayır.
2. Dönen serial listesini worker’lara dağıt.
3. Her worker:
   - `useDevice` çağırır
   - Android ADB bağlantısını Appium hostunda (yalnızca kendi Appium'unda) veya normalize edilmiş iOS WDA URL'sini hazırlar
   - Appium testini çalıştırır
4. Her zaman `finally` içinde group release yap:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?group=GROUP_ID"
```

Builds kaydının `Finished` (*Tamamlandı*) olması rezervasyonun kapandığını (açık release veya
timeout) gösterir; tüm worker testlerinin geçtiği anlamına gelmez. Pass/fail
için worker/test exit code'larını ve assertion sonuçlarını esas al.

---

## 7) Yüksek paralellik için stabilite checklist

- Harici beslemeli USB hub kullan (özellikle 8+ cihaz).
- iOS provider’ın hostta sağlıklı çalıştığını doğrula.
- Şu logları izle:
  - `mercury-provider`
  - `mercury-websocket`
  - iOS provider logları (`~/.mercury-farm-runtime/ios-provider.launchd.out.log` ve `.err.log`)
- Timeout değerlerini kademeli artır.
- Önce düşük paralel (2-4) ile başlayıp aşamalı yükselt.

---

## 8) CI matrix örneği (2-4 worker)

GitHub Actions'ta 2-4 worker arası paralel koşum için örnek:

- Matrix `worker: [1,2,3,4]` tanımlanır.
- `workers` input değeri kadar worker aktif edilir.
- Her aktif worker kendi cihazını `amount=1` ile ayırır.
- `useDevice` ile `remoteConnectUrl` alır.
- Android'de kendi Appium'unu kullanıyorsan `adb connect` Appium hostunda çalışır (başka bir makinedeyse SSH ile); Mercury'nin Appium'unda gerekmez. iOS'ta WDA adresine şema yoksa `http://` eklenir.
- Testi çalıştırır.
- `always()` cleanup adımında `group` mutlaka bırakılır.

Yukarıdaki YAML örneğini kullanmak için depoda `MERCURY_BASE_URL` (`http://YOUR_DOMAIN`) ve `MERCURY_TOKEN` secret'larını tanımla, test komutunu da kendi projene göre değiştir.

`macos-latest`, GitHub'ın internetteki kendi makinelerinde çalışır; bunlar normalde senin ağındaki Mercury'ye ulaşamaz. Bunun yerine o ağda self-hosted runner kullan (`runs-on: self-hosted`); bir runner aynı anda tek iş çalıştırdığı için her worker'a bir runner gerekir. Bunun için Mercury'yi internete açma.
