# AI Assistants (MCP) (EN + TR)

[English](#english) · [Türkçe](#türkçe) · [Documentation index](./index.md)

Mercury ships a built-in [Model Context Protocol](https://modelcontextprotocol.io)
server. Connect GitHub Copilot, Claude, Cursor, or any MCP client and drive the
device farm in plain language: find free devices, reserve them for a run, get
the remote connect URL, release them, and read Builds and usage history.

---

## English

### Endpoint and authentication

> **Self-signed certificate:** Mercury generates its own HTTPS certificate, which MCP clients reject as long as the computer does not trust it. In that case write `http://` instead of `https://` in the addresses below (it sends the token unencrypted, so use it only on a network you trust), or trust the certificate on the client ([Notes](#notes)).

- URL: `https://YOUR_DOMAIN/api/v1/mcp` (Streamable HTTP, stateless)
- Protocol: `2026-07-28` and the older versions from `2024-11-05` on. The client
  picks one by itself.
- Auth: the same access token as the REST API. Create it in **Settings → Keys**
  and send it as `Authorization: Bearer YOUR_TOKEN`.

Every tool call is forwarded to the Mercury REST API with your own token, so
permissions, quotas (for example the 2-device limit for non-admin users), and
validation are identical to calling the API directly. Admin-only tools are
listed only for admin tokens.

### Tools

| Tool | What it does | REST API |
| --- | --- | --- |
| `whoami` | Token owner (email, name, privilege) | `GET /user` |
| `list_devices` | Compact device list; filter by `platform`, `state`, `version`, `query` | `GET /devices` |
| `get_device` | Full details of one device | `GET /devices/{serial}` |
| `list_my_devices` | Devices you currently control | `GET /user/devices` |
| `reserve_devices` | Reserve devices for a run (shows on **Builds**) | `GET /autotests` |
| `connect_device` | Take control; returns `remoteConnectUrl` and ready Appium capabilities | `POST /autotests/useDevice` |
| `release_devices` | Release a reservation, optionally with `passed`/`failed` | `DELETE /autotests` |
| `list_builds` / `get_build` | Automation run history and scenarios | `GET /builds`, `GET /builds/{id}` |
| `report_scenarios` | Store scenario results for a run | `PUT /builds/{id}/scenarios` |
| `get_usage` (admin) | Who used which device and for how long | `GET /usage` |

`list_devices` reports each device's `state` as `available`, `in_use`,
`in_use_by_you`, `preparing`, or `offline`.

### Client setup

The **MCP for AI agents** page in the sidebar shows the server URL, the
Authorization header and a ready client configuration.

**VS Code (GitHub Copilot)** — `.vscode/mcp.json` (VS Code asks for the token
once and stores it securely):

```json
{
  "inputs": [
    {"type": "promptString", "id": "mercury-token", "description": "Mercury access token", "password": true}
  ],
  "servers": {
    "mercury": {
      "type": "http",
      "url": "https://YOUR_DOMAIN/api/v1/mcp",
      "headers": {"Authorization": "Bearer ${input:mercury-token}"}
    }
  }
}
```

**Claude Code**

```bash
claude mcp add --transport http mercury https://YOUR_DOMAIN/api/v1/mcp \
  --header "Authorization: Bearer YOUR_TOKEN"
```

**Cursor** — `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "mercury": {
      "url": "https://YOUR_DOMAIN/api/v1/mcp",
      "headers": {"Authorization": "Bearer YOUR_TOKEN"}
    }
  }
}
```

### Example prompts

- "Is there a free Android 14 device? Show model and battery."
- "Reserve one iOS device for run `login-smoke`, give me the WebDriverAgent URL."
- "Release group `GROUP_ID` and mark it failed."
- "Which builds failed today, and on which devices?"
- "Who used device `SERIAL` this week?" (admin)

### Check the endpoint with cURL

```bash
curl -sS http://YOUR_DOMAIN/api/v1/mcp \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A `401` means the token is missing or invalid.

### Use with Appium MCP

Mercury MCP brokers devices; [Appium MCP](https://github.com/appium/appium-mcp)
drives them (screenshots, taps, typing, locators, test code generation). Add
both servers to the same client and the assistant can run a whole flow: find a
device, explore the app, report bugs with screenshots, and write the test.

1. Add Appium MCP next to Mercury, for example in `.vscode/mcp.json`:

   ```json
   "appium": {
     "type": "stdio",
     "command": "npx",
     "args": ["-y", "appium-mcp@latest"],
     "env": {"ANDROID_HOME": "/path/to/android/sdk"}
   }
   ```

2. Register the `~/.android/adbkey.pub` of the machine that runs Appium MCP
   under **Settings → Keys → ADB keys** (Android only).
3. `connect_device` returns an `appium` block next to `remoteConnectUrl`:

   ```json
   {
     "remoteConnectUrl": "YOUR_DOMAIN:12010",
     "appium": {
       "platform": "android",
       "setup": [
         "adb connect YOUR_DOMAIN:12010",
         "adb -s YOUR_DOMAIN:12010 get-state",
         "adb -s YOUR_DOMAIN:12010 shell echo mercury-ready"
       ],
       "capabilities": {
         "platformName": "Android",
         "appium:automationName": "UiAutomator2",
         "appium:udid": "YOUR_DOMAIN:12010",
         "appium:newCommandTimeout": 300,
         "appium:noReset": true
       }
     }
   }
   ```

   Run `appium.setup` on the Appium host. For Android, check that the last
   two commands return `device` and `mercury-ready`. A device can report
   `unauthorized` or `offline` for a moment after `adb connect`; ask again for up
   to ten seconds. If it stays offline, disconnect only that endpoint and retry
   once. Stop on failure and record the failed step.
   Pass the returned `appium.session` directly to `appium_session_management`.
   It includes `action=create`, `platform` and JSON-encoded `capabilities`.
   The example above shows the raw capabilities for other clients.
   For iOS, send a GET request to `appium.statusUrl` from the Appium host
   with a five-second timeout. Check for HTTP 200 and `value.ready=true`
   before creating the session. The capabilities point XCUITest to Mercury's WebDriverAgent
   (`appium:webDriverAgentUrl`, `appium:useNewWDA: false`).
4. To use Mercury's Appium server instead of a local one, also pass
   `remoteServerUrl: http://YOUR_DOMAIN/appium`; it runs `adb connect` for
   Android itself. See [Appium](./appium-integration.md).

Example prompt: *"Reserve a free Android device for run `login-explore`,
connect it with Appium, try logging in with a wrong password, take a
screenshot of the error, write a Java test for this flow, then release the
device as passed."*

iOS note: XCUITest uses Mercury's WebDriverAgent, so UI actions work without
building WDA. Features that need a local USB connection to the device (such as
installing apps through XCUITest) may not work from another machine.

### Notes

- Android: `adb connect <remoteConnectUrl>` works only from a host whose
  `~/.android/adbkey.pub` is registered under **Settings → Keys → ADB keys**.
- Self-signed HTTPS: Node-based clients reject unknown certificates. Download the
  Mercury certificate from `http://YOUR_DOMAIN/mercury.crt` and trust it (for
  example `NODE_EXTRA_CA_CERTS=/path/to/mercury.crt`), or use a trusted
  certificate.
- App installation is not exposed through MCP yet.

---

## Türkçe

### Endpoint ve kimlik doğrulama

> **Self-signed sertifika:** Mercury kendi HTTPS sertifikasını üretir; bilgisayar ona güvenmediği sürece MCP istemcileri bağlantıyı reddeder. Bu durumda aşağıdaki adreslerde `https://` yerine `http://` yazın (token bu yolla şifrelenmeden gider; yalnızca güvendiğiniz bir ağda kullanın) ya da sertifikayı istemcide güvenilir yapın ([Notlar](#notlar)).

- URL: `https://YOUR_DOMAIN/api/v1/mcp` (Streamable HTTP, durumsuz)
- Protokol: `2026-07-28` ve `2024-11-05`'ten itibaren eski sürümler. İstemci
  uygun olanı kendisi seçer.
- Kimlik doğrulama: REST API ile aynı erişim token'ı. **Settings → Keys**
  ekranından oluşturup `Authorization: Bearer YOUR_TOKEN` olarak gönderin.

Her tool çağrısı sizin token'ınızla Mercury REST API'ye iletilir. Bu yüzden
yetkiler, kotalar (örneğin admin olmayan kullanıcılar için 2 cihaz sınırı) ve
validasyonlar API'yi doğrudan çağırmakla aynıdır. Admin tool'ları yalnızca
admin token'larında listelenir.

### Tool'lar

| Tool | Ne yapar | REST API |
| --- | --- | --- |
| `whoami` | Token sahibi (e-posta, isim, yetki) | `GET /user` |
| `list_devices` | Sade cihaz listesi; `platform`, `state`, `version`, `query` ile filtre | `GET /devices` |
| `get_device` | Tek cihazın tüm detayları | `GET /devices/{serial}` |
| `list_my_devices` | Şu an kontrol ettiğiniz cihazlar | `GET /user/devices` |
| `reserve_devices` | Run için cihaz ayırır (**Builds** sayfasında görünür) | `GET /autotests` |
| `connect_device` | Cihazı alır; `remoteConnectUrl` ve hazır Appium capability'lerini döner | `POST /autotests/useDevice` |
| `release_devices` | Rezervasyonu bırakır, istenirse `passed`/`failed` işaretler | `DELETE /autotests` |
| `list_builds` / `get_build` | Otomasyon run geçmişi ve senaryolar | `GET /builds`, `GET /builds/{id}` |
| `report_scenarios` | Run'ın senaryo sonuçlarını kaydeder | `PUT /builds/{id}/scenarios` |
| `get_usage` (admin) | Kim hangi cihazı ne kadar kullandı | `GET /usage` |

`list_devices` her cihazın `state` değerini `available`, `in_use`,
`in_use_by_you`, `preparing` veya `offline` olarak verir.

### İstemci kurulumu

Kenar menüdeki **MCP for AI agents** sayfası sunucu adresini, Authorization
başlığını ve hazır istemci ayarını gösterir.

Yukarıdaki İngilizce bölümdeki **VS Code**, **Claude Code** ve **Cursor**
örneklerini kullanın; `YOUR_DOMAIN` ve `YOUR_TOKEN` değerlerini kendi
ortamınıza göre değiştirin. Endpoint'i oradaki cURL örneğiyle deneyebilirsiniz;
`401` dönerse token eksik veya geçersizdir.

### Örnek komutlar

- "Boşta Android 14 cihaz var mı? Model ve bataryasını göster."
- "`login-smoke` run'ı için bir iOS cihaz ayır, WebDriverAgent URL'sini ver."
- "`GROUP_ID` grubunu bırak ve failed olarak işaretle."
- "Bugün hangi build'ler fail oldu, hangi cihazlarda?"
- "`SERIAL` cihazını bu hafta kim kullandı?" (admin)

### Appium MCP ile birlikte

Mercury MCP cihazı ayırır;
[Appium MCP](https://github.com/appium/appium-mcp) cihazı kullanır (ekran
görüntüsü, dokunma, yazı yazma, locator ve test kodu üretimi). İkisini aynı
istemciye eklediğinizde asistan uçtan uca çalışabilir: cihaz bulur, uygulamayı
gezer, hataları ekran görüntüsüyle raporlar ve testi yazar.

1. Appium MCP'yi Mercury'nin yanına ekleyin (İngilizce bölümdeki
   `.vscode/mcp.json` örneği).
2. Android için Appium MCP'nin çalıştığı makinenin `~/.android/adbkey.pub`
   anahtarını **Settings → Keys → ADB keys** altına kaydedin.
3. `connect_device`, `remoteConnectUrl` yanında bir `appium` bloğu döner.
   `appium.setup` komutlarını Appium sunucusunda çalıştırın. Android'de
   son iki komutun `device` ve `mercury-ready` döndürdüğünü kontrol edin. Cihaz
   `adb connect`'ten sonra kısa süre `unauthorized` veya `offline` görünebilir;
   durumu en fazla on saniye boyunca yeniden sorgulayın. `offline` kalırsa
   yalnızca o cihazın bağlantısını kesip bir kez daha deneyin. Hata sürerse
   durun ve başarısız adımı kaydedin. `appium.session` alanını
   doğrudan `appium_session_management` aracına verin. Bu alan `action=create`,
   `platform` ve JSON metnine çevrilmiş `capabilities` içerir. iOS'ta Appium
   sunucusundan `appium.statusUrl` adresine beş saniye zaman aşımıyla GET
   isteği gönderin. Oturumu açmadan önce HTTP 200 ve `value.ready=true`
   döndüğünü doğrulayın. Ayarlar XCUITest'i Mercury'nin WebDriverAgent'ına yönlendirir
   (`appium:webDriverAgentUrl`, `appium:useNewWDA: false`).
4. Yerel Appium yerine Mercury'nin Appium sunucusunu kullanacaksanız
   `remoteServerUrl: http://YOUR_DOMAIN/appium` de verin; Android için
   `adb connect`'i kendisi yapar. Bkz. [Appium](./appium-integration.md#türkçe).

Örnek komut: *"`login-explore` run'ı için boşta bir Android cihaz ayır,
Appium ile bağlan, yanlış şifreyle giriş yapmayı dene, hata ekranının
görüntüsünü al, bu akış için Java testi yaz, sonra cihazı passed olarak
bırak."*

iOS notu: XCUITest Mercury'nin WebDriverAgent'ını kullandığı için arayüz
işlemleri WDA derlemeden çalışır. Cihaza yerel USB bağlantısı gerektiren
özellikler (XCUITest üzerinden uygulama kurma gibi) başka bir makineden
çalışmayabilir.

### Notlar

- Android: `adb connect <remoteConnectUrl>` yalnızca `~/.android/adbkey.pub`
  anahtarı **Settings → Keys → ADB keys** altında kayıtlı olan makineden çalışır.
- Self-signed HTTPS: Node tabanlı istemciler bilinmeyen sertifikaları reddeder.
  Mercury sertifikasını `http://YOUR_DOMAIN/mercury.crt` adresinden indirip
  güvenilir yapın (örneğin `NODE_EXTRA_CA_CERTS=/path/to/mercury.crt`) veya
  güvenilir bir sertifika kullanın.
- Uygulama kurulumu henüz MCP üzerinden sunulmuyor.
