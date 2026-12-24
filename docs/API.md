# API Reference (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

This is a practical quick reference for the Mercury REST API.

---

## English

### Authentication

> **Self-signed certificate:** Mercury generates its own HTTPS certificate, which scripts and test clients reject (`CERTIFICATE_VERIFY_FAILED`). That is why the commands here use `http://YOUR_DOMAIN`. It sends the token unencrypted, so use it only on a network you trust. For `https://`, download the certificate from `http://YOUR_DOMAIN/mercury.crt` and trust it on the client.

Generate an access token in the UI (`Settings -> Keys -> Access tokens`) and use it:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" http://YOUR_DOMAIN/api/v1/user
```

### OpenAPI / Swagger

- OpenAPI JSON: `https://YOUR_DOMAIN/api/v1/scheme`
- Alias (compatible): `https://YOUR_DOMAIN/api/v1/swagger.json`
- Swagger UI: `https://YOUR_DOMAIN/api/v1/docs`
- Swagger YAML in repo: `lib/units/api/swagger/api_v1.yaml`
- Swagger docs endpoints are publicly reachable (no Bearer token required to open docs pages).

### AI assistants (MCP)

- MCP endpoint: `https://YOUR_DOMAIN/api/v1/mcp` (same Bearer token). See [AI Assistants (MCP)](./mcp.md).

### Frequently used endpoints

#### Devices

- `GET /api/v1/devices`
- `GET /api/v1/devices/{serial}`
- `PUT /api/v1/devices/{serial}`

#### User

- `GET /api/v1/user`
- `GET /api/v1/user/devices`
- `POST /api/v1/user/devices`
- `DELETE /api/v1/user/devices/{serial}`
- `POST /api/v1/user/devices/{serial}/remoteConnect`
- `DELETE /api/v1/user/devices/{serial}/remoteConnect`
- `POST /api/v1/user/adbPublicKeys` — register the Appium/ADB host public key
- `DELETE /api/v1/user/adbPublicKeys` — remove a registered ADB key by fingerprint

#### Automation

- `GET /api/v1/autotests`
- `DELETE /api/v1/autotests`
- `GET /api/v1/autotests/{id}/addDevices`
- `POST /api/v1/autotests/useDevice`
- `POST /api/v1/autotests/install/{serial}`
- `GET /api/v1/builds`
- `DELETE /api/v1/builds/{id}`
- `DELETE /api/v1/builds`

#### Device usage (admin)

- `GET /api/v1/usage` — who used which device and for how long; filters: `from`, `to` (ISO date or epoch ms, default today 00:00 → now), `email`, `serial`, `host` (machine IP), `active`
- `DELETE /api/v1/usage/{id}` — delete one completed usage record
- `DELETE /api/v1/usage` — delete completed usage records matching the same filters (running sessions are kept)

For complete parameters, topology rules, and examples, see
[Automation API](./automation-api.md). Key rules: `run` and `timeout`
(`60..10800`) are required; provide either `amount` or `serials`; `serials`
takes precedence over filters.

### Minimal cURL examples

List devices:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" http://YOUR_DOMAIN/api/v1/devices
```

Use one device:

```bash
curl -X POST -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"serial":"DEVICE_SERIAL"}' \
  http://YOUR_DOMAIN/api/v1/user/devices
```

Start remote connect:

```bash
curl -X POST -H "Authorization: Bearer YOUR_TOKEN" \
  http://YOUR_DOMAIN/api/v1/user/devices/DEVICE_SERIAL/remoteConnect
```

Reserve, use, and release one automation device:

```bash
CAPTURE="$(curl -sS -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?amount=1&timeout=600&run=api-smoke&type=android&need_amount=true")"
GROUP_ID="$(printf '%s' "$CAPTURE" | jq -r '.group.id')"
SERIAL="$(printf '%s' "$CAPTURE" | jq -r '.group.devices[0].serial')"

curl -sS -X POST -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" -d "{\"serial\":\"$SERIAL\"}" \
  http://YOUR_DOMAIN/api/v1/autotests/useDevice

curl -sS -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?group=$GROUP_ID"
```

Always run the last command, even after a failed test: put it into the cleanup
(`finally`) of your test run.

The resulting Builds state `Finished` means the reservation closed (explicit
release or timeout), not that test assertions passed. Add
`&result=passed|failed` to the release call to show `Passed` or `Failed` on the
Builds page instead.

---

## Türkçe

### Kimlik doğrulama

> **Self-signed sertifika:** Mercury kendi HTTPS sertifikasını üretir; script'ler ve test istemcileri bunu reddeder (`CERTIFICATE_VERIFY_FAILED`). Bu yüzden buradaki komutlar `http://YOUR_DOMAIN` kullanır. Token bu yolla şifrelenmeden gider; yalnızca güvendiğiniz bir ağda kullanın. `https://` için sertifikayı `http://YOUR_DOMAIN/mercury.crt` adresinden indirip istemcide güvenilir yapın.

UI'dan (`Settings -> Keys -> Access tokens`) token üretin ve şu şekilde kullanın:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" http://YOUR_DOMAIN/api/v1/user
```

### OpenAPI / Swagger

- OpenAPI JSON: `https://YOUR_DOMAIN/api/v1/scheme`
- Alternatif (uyumlu alias): `https://YOUR_DOMAIN/api/v1/swagger.json`
- Swagger UI: `https://YOUR_DOMAIN/api/v1/docs`
- Repodaki Swagger YAML: `lib/units/api/swagger/api_v1.yaml`
- Swagger doküman endpointleri herkese açık (dokümanı açmak için Bearer token gerekmez).

### AI asistanları (MCP)

- MCP endpoint'i: `https://YOUR_DOMAIN/api/v1/mcp` (aynı Bearer token). Bkz. [Yapay zekâ asistanları (MCP)](./mcp.md#türkçe).

### Sık kullanılan endpointler

#### Cihazlar

- `GET /api/v1/devices`
- `GET /api/v1/devices/{serial}`
- `PUT /api/v1/devices/{serial}`

#### Kullanıcı

- `GET /api/v1/user`
- `GET /api/v1/user/devices`
- `POST /api/v1/user/devices`
- `DELETE /api/v1/user/devices/{serial}`
- `POST /api/v1/user/devices/{serial}/remoteConnect`
- `DELETE /api/v1/user/devices/{serial}/remoteConnect`
- `POST /api/v1/user/adbPublicKeys` — Appium/ADB hostunun public key'ini kaydeder
- `DELETE /api/v1/user/adbPublicKeys` — kayıtlı ADB key'i fingerprint ile siler

#### Otomasyon

- `GET /api/v1/autotests`
- `DELETE /api/v1/autotests`
- `GET /api/v1/autotests/{id}/addDevices`
- `POST /api/v1/autotests/useDevice`
- `POST /api/v1/autotests/install/{serial}`
- `GET /api/v1/builds`
- `DELETE /api/v1/builds/{id}`
- `DELETE /api/v1/builds`

#### Cihaz kullanımı (admin)

- `GET /api/v1/usage` — hangi kullanıcının hangi cihazı ne kadar kullandığı; filtreler: `from`, `to` (ISO tarih veya epoch ms, varsayılan bugün 00:00 → şimdi), `email`, `serial`, `host` (makine IP), `active`
- `DELETE /api/v1/usage/{id}` — tek bir tamamlanmış kullanım kaydını siler
- `DELETE /api/v1/usage` — aynı filtrelere uyan tamamlanmış kullanım kayıtlarını siler (devam eden oturumlar korunur)

Tüm parametreler, topoloji kuralları ve örnekler için
[Automation API](./automation-api.md#türkçe) dokümanına bak. Temel kurallar: `run` ve
`timeout` (`60..10800`) zorunludur; `amount` veya `serials` verilir; `serials`
filtrelerden önceliklidir.

### Minimal cURL örnekleri

Cihazları listele:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" http://YOUR_DOMAIN/api/v1/devices
```

Bir cihazı kullan:

```bash
curl -X POST -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -d '{"serial":"DEVICE_SERIAL"}' \
  http://YOUR_DOMAIN/api/v1/user/devices
```

Uzak bağlantıyı başlat:

```bash
curl -X POST -H "Authorization: Bearer YOUR_TOKEN" \
  http://YOUR_DOMAIN/api/v1/user/devices/DEVICE_SERIAL/remoteConnect
```

Bir otomasyon cihazı ayır, kullan ve bırak:

```bash
CAPTURE="$(curl -sS -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?amount=1&timeout=600&run=api-smoke&type=android&need_amount=true")"
GROUP_ID="$(printf '%s' "$CAPTURE" | jq -r '.group.id')"
SERIAL="$(printf '%s' "$CAPTURE" | jq -r '.group.devices[0].serial')"

curl -sS -X POST -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" -d "{\"serial\":\"$SERIAL\"}" \
  http://YOUR_DOMAIN/api/v1/autotests/useDevice

curl -sS -X DELETE -H "Authorization: Bearer YOUR_TOKEN" \
  "http://YOUR_DOMAIN/api/v1/autotests?group=$GROUP_ID"
```

Son komutu, test başarısız olsa bile her zaman çalıştır: test koşumunun temizlik
adımına (`finally`) koy.

Builds kaydındaki `Finished` (`Tamamlandı`), rezervasyonun kapandığını (açık
release veya timeout) gösterir; test assertion'larının geçtiği anlamına gelmez.
Builds sayfasında bunun yerine `Passed` (`Geçti`) veya `Failed` (`Başarısız`)
göstermek için release çağrısına `&result=passed|failed` ekle.
