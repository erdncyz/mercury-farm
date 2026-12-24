# Mercury Device Farm — Architecture Document

[Türkçe](./mimari.md) · [Documentation index](./index.md)

> **Platform:** macOS (optimized for macOS since iOS automation requires Xcode tooling on host)  
> **License:** Apache-2.0 (the web UI is proprietary)

---

## Table of Contents

1. [Overview](#1-overview)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Tech Stack](#3-tech-stack)
4. [Backend Architecture](#4-backend-architecture)
   - 4.1 [Microservice Structure (CLI-Based)](#41-microservice-structure-cli-based)
   - 4.2 [Service Catalog](#42-service-catalog)
   - 4.3 [Messaging Layer (ZeroMQ + Protocol Buffers)](#43-messaging-layer-zeromq--protocol-buffers)
   - 4.4 [Database Layer (MongoDB)](#44-database-layer-mongodb)
   - 4.5 [Authentication](#45-authentication)
   - 4.6 [REST API](#46-rest-api)
   - 4.7 [WebSocket Server](#47-websocket-server)
   - 4.8 [Automation](#48-automation)
5. [Frontend Architecture](#5-frontend-architecture)
   - 5.1 [Application Entry Point and Provider Chain](#51-application-entry-point-and-provider-chain)
   - 5.2 [Routing](#52-routing)
   - 5.3 [State Management](#53-state-management)
   - 5.4 [Dependency Injection (InversifyJS)](#54-dependency-injection-inversifyjs)
   - 5.5 [API Layer](#55-api-layer)
   - 5.6 [Component Organization](#56-component-organization)
   - 5.7 [Internationalization (i18n)](#57-internationalization-i18n)
6. [Device Lifecycle](#6-device-lifecycle)
   - 6.1 [Android Device Flow](#61-android-device-flow)
   - 6.2 [iOS Device Flow](#62-ios-device-flow)
   - 6.3 [Screen Streaming Architecture](#63-screen-streaming-architecture)
   - 6.4 [Reaper (Cleanup) Mechanism](#64-reaper-cleanup-mechanism)
   - 6.5 [Simulators and TVs](#65-simulators-and-tvs)
7. [Infrastructure and Deployment](#7-infrastructure-and-deployment)
   - 7.1 [Docker Compose Topology](#71-docker-compose-topology)
   - 7.2 [Nginx Reverse Proxy](#72-nginx-reverse-proxy)
   - 7.3 [SSL/TLS](#73-ssltls)
   - 7.4 [Network Topology](#74-network-topology)
8. [Wire Protocol (Message Types)](#8-wire-protocol-message-types)
9. [Directory Structure](#9-directory-structure)
10. [Security Architecture](#10-security-architecture)

---

## 1. Overview

Mercury Device Farm is a **device farm** platform that enables remote control of real phones, tablets and TVs through a browser. Users can view devices via the web interface, reserve them, watch their screens live, send touch inputs, install applications, and run ADB/shell commands. Automated tests, scripts and AI assistants use the same devices through Appium, the REST API and MCP.

### Key Capabilities

| Capability | Description |
|------------|-------------|
| **Real-Time Screen Streaming** | Live H.264 video over WebRTC or a WebSocket, MJPEG as the fallback; single pictures from LG TVs and Rokus. See [Screen streaming](./streaming.md) |
| **Remote Touch Control** | Touch, swipe, and type inputs from the browser; the keys of the remote for Android TV, Apple TV, LG TV and Roku |
| **Application Management** | Install and uninstall apps (APK, IPA, TV packages); list and open the apps of Samsung, LG and Roku TVs |
| **Group & Team Management** | Organize devices into groups, scheduling, user/team-based access |
| **Multi-Auth Support** | Mock, LDAP, OAuth2, OpenID Connect, SAML2. See [Sign-in methods](./authentication.md) |
| **File System Access** | Browse and download the files of Android devices and iOS simulators |
| **Media Upload** | Upload photos and videos to the Android gallery (not supported on iOS) |
| **Clipboard Access** | Read and write text on Android and iOS device clipboards |
| **Shell Access** | Shell commands on Android devices; ADB [from your own computer](./android-setup.md#connect-from-your-own-machine-with-adb) |
| **Logcat Streaming** | Real-time logs of Android devices (logcat), iPhones, iPads and iOS simulators, and of an app on a Roku |
| **Test Automation** | Appium server with the Inspector, and an API that reserves devices for test runs and keeps their results. See [4.8](#48-automation) |
| **AI Assistants** | MCP endpoint through which assistants find a device, reserve it and connect to it. See [MCP](./mcp.md) |
| **Usage Reports and Logs** | For admins: who used which device and for how long, and Mercury's own warnings and errors. See [4.8](#48-automation) |
| **iOS Simulators** | The simulators that run on the Mac, including the iPhone Duo. See [Simulators](./ios-setup.md#simulators-and-the-iphone-duo) |
| **Android TV Support** | Over USB or the network. See [Android TV](./android-setup.md#step-2--prepare-an-android-tv-optional) |
| **Apple TV Support** | Live screen, remote keys and typing over the network (experimental). See [Apple TV](./apple-tv.md) |
| **Tizen TV Support** | Open, inspect and install apps on Samsung TVs, without a live screen or remote keys (experimental). See [Samsung TV](./smart-tv-tizen.md) |
| **LG TV and Roku Support** | Remote keys, typing, pictures and apps over the network (experimental). See [LG TV and Roku](./lg-roku.md) |
| **VNC Support** | A device behind a VNC server; its worker (`vnc-device`) is started by hand |

---

## 2. High-Level Architecture

```
┌───────────────────────────────────────────┐   ┌──────────────────────────────────────────┐
│                AUTOMATION                 │   │                 BROWSER                  │
│       tests, scripts, AI assistants       │   │     React UI, live screen, Inspector     │
└─────────────────────┬─────────────────────┘   └───────────────┬──────────────────────┬───┘
                      │ HTTP, HTTPS                 HTTPS, WSS  │        WebRTC (UDP)  │
                      ▼                                         ▼                      │
┌──────────────────────────────────────────────────────────────────────────────────┐   │
│                  NGINX   :443 (HTTPS) / :80 (HTTP, no redirect)                  │   │
│ ┌────────────────┬──────────┬───────────────┬──────────────┬───────────────────┐ │   │
│ │ /  /auth/  /s/ │  /api/   │  /socket.io/  │   /appium/   │   /d/…/<port>/    │ │   │
│ │                │          │               │  /inspector  │                   │ │   │
│ └────────┬───────┴─────┬────┴───────┬───────┴───────┬──────┴─────────┬─────────┘ │   │
└──────────┼─────────────┼────────────┼───────────────┼────────────────┼───────────┘   │
           ▼             ▼            ▼               ▼                │               │
   ┌───────────────┐ ┌───────┐  ┌───────────┐ ┌───────────────┐        │               │
   │      app      │ │  api  │  │ websocket │ │    Appium     │        │               │
   │    auth-*     │ │ REST  │  │ Socket.IO │ │     :4723     │        │ live screen   │
   │   storage-*   │ │  MCP  │  │           │ │  on the Mac   │        │               │
   └───────────────┘ └───┬───┘  └─────┬─────┘ └───────┬───────┘        │               │
                         │ ZeroMQ     │               │ remote address │               │
                         ▼            ▼               ▼                ▼               ▼
┌─────────────────────────────────────────────┐   ┌────────────────────────────────────────┐
│           TriProxy-App (app side)           │   │             DEVICE WORKERS             │
│    PUB :7150   DEALER :7160   PULL :7170    │   │         one process per device         │
└──────────────────────┬──────────────────────┘   │                                        │
            commands ▼ │ ▲ answers, events        │ In Docker, started by the provider:    │
┌──────────────────────┴──────────────────────┐   │   Android, Android TV, LG TV, Roku     │
│                  processor                  │   │                                        │
│        bridge between the two sides         │   │ On the Mac, started by ios-provider:   │
└──────────────────────┬──────────────────────┘   │   iPhone, iPad, Apple TV, simulators   │
            commands ▼ │ ▲ answers, events        │                                        │
┌──────────────────────┴──────────────────────┐   │ On the Mac, started by hand:           │
│         TriProxy-Dev (device side)          │   │   Samsung TV                           │
│    PUB :7250   DEALER :7260   PULL :7270    ├◄─►┤                                        │
└─────────────────────────────────────────────┘   └────────────────────────────────────────┘

┌────────────────────────────┐ ┌────────────────────────────┐ ┌────────────────────────────┐
│   MongoDB (replica set)    │ │           reaper           │ │       groups-engine        │
│                            │ │                            │ │                            │
│  users, groups, devices,   │ │ reports a device as absent │ │ keeps the device lists of  │
│   test runs, usage, logs   │ │  when its heartbeats stop  │ │      the groups right      │
└────────────────────────────┘ └────────────────────────────┘ └────────────────────────────┘
```

- **One entrance.** Browsers and tests reach Mercury through Nginx, with two exceptions: WebRTC video goes over UDP straight from the device worker to the browser ([6.3](#63-screen-streaming-architecture)), and a tool on another computer connects straight to the remote address of a reserved device ([4.8](#48-automation)).
- **Commands and answers.** `api` and `websocket` hand a command to the app side of the message bus. The processor passes it to the device side, where the worker of the device hears it. Answers and events come back the same way ([4.3](#43-messaging-layer-zeromq--protocol-buffers)).
- **One worker per device.** Every device has a process of its own. If it ends, only this device is affected ([6](#6-device-lifecycle)).
- **One place for the state.** MongoDB holds users, groups, devices and test runs. The processor writes down what the workers report ([4.4](#44-database-layer-mongodb)).

---

## 3. Tech Stack

The tables name the major version. The exact versions are in `package.json` and `ui/package.json`.

### Backend

| Category | Technology | Version | Purpose |
|----------|-----------|---------|---------|
| **Runtime** | Node.js | 26 | Server runtime environment |
| **Language** | TypeScript + JavaScript | 5 | Type-safe development |
| **HTTP Framework** | Express.js | 5 | REST API and static file serving |
| **Database** | MongoDB | 7 | Document-based data storage (Replica Set) |
| **Messaging** | ZeroMQ (zeromq) | 6 | Inter-service asynchronous messaging |
| **Serialization** | Protocol Buffers (protobuf-ts) | 2 | Binary message serialization |
| **WebSocket** | Socket.IO | 4 | Real-time client-server communication |
| **WebSocket (Raw)** | ws | 8 | Binary screen streaming |
| **WebRTC** | werift | 0.x | Screen video over UDP |
| **Authentication** | Passport.js | 0.x | OAuth2 and SAML2 sign-in |
| **OpenID Connect** | openid-client | 5 | OpenID Connect sign-in |
| **JWT** | jws | 3 | Token-based authorization |
| **Plugins** | @devicefarmer/stf-syrup | 2 | Loads the plugins of a device worker |
| **Device Communication** | @u4/adbkit | 5 | Android ADB protocol |
| **Android Video** | scrcpy server | — | H.264 video of the screen; the server is in `lib/units/device/resources/` |
| **Screen Capture** | minicap-prebuilt | 1 | Android screenshots and the MJPEG fallback |
| **Touch Input** | minitouch-prebuilt | 1 | Android touch simulation |
| **iOS Automation** | WebDriverAgent (Appium) | 17 | iOS tests, and manual control below iOS 27 |
| **iOS Tunnel** | appium-ios-remotexpc | 6 | RemoteXPC tunnel for iOS and tvOS 27 or later |
| **iOS Video** | @appium/media-proxy | 1 | Turns the HEVC stream of iOS and tvOS 27 or later into H.264 |
| **iOS Simulators** | node-simctl | 10 | Finds simulators; Meta idb shows and controls them |
| **Tizen** | chrome-remote-interface | 0.x | Inspecting Samsung TV apps; Samsung's `sdb` tool reaches the TV |
| **LG TV, Roku** | SSAP (WebSocket), ECP (HTTP) | — | Remote control; LG apps are installed over `ssh` |
| **USB (iOS)** | @irdk/usbmux | 0.x | iOS USB multiplexing |
| **File Storage** | @aws-sdk/client-s3 | 3 | S3-compatible object storage |
| **Images** | sharp | 0.x | Makes screenshots smaller and turns them upright |
| **Error Tracking** | @sentry/node | 11 | Error reporting, only with `SENTRY_DSN` |
| **CLI Framework** | yargs | 17 | Command-line interface |
| **API Documentation** | swagger-ui-express + express-openapi | 5 / 12 | OpenAPI/Swagger |
| **MCP** | @modelcontextprotocol/server | 2 | MCP endpoint for AI assistants |
| **Rate Limiting** | express-rate-limit | 8 | API request rate limiting |
| **Serial Port** | serialport | 13 | Serial communication with an [ESP32 board](./esp32.md) |
| **VNC** | rfb2 | 0.x | VNC protocol support |
| **LDAP** | ldapjs | 1 | LDAP directory integration |

### Frontend

| Category | Technology | Version | Purpose |
|----------|-----------|---------|---------|
| **UI Framework** | React | 18 | Component-based user interface |
| **Build Tool** | Vite | 6 | Fast development and bundling |
| **Transpiler** | SWC (via @vitejs/plugin-react-swc) | 3 | Fast TypeScript/JSX compilation |
| **Language** | TypeScript | 5 | Type-safe frontend development |
| **State Management** | MobX | 6 | Reactive state management |
| **State Persistence** | mobx-persist-store | 1 | Persist MobX state to localStorage |
| **Server State** | TanStack React Query | 5 | API data management, cache, retry |
| **DI Container** | InversifyJS | 6 | Dependency injection |
| **Routing** | React Router | 7 | Hash-based page routing |
| **UI Kit** | Own components (`src/components/ds`, CSS modules) | — | Base UI components |
| **Icons** | lucide-react | 1 | Icons |
| **HTTP Client** | Axios | 1 | REST API requests |
| **WebSocket Client** | Socket.IO Client | 4 | Real-time communication |
| **i18n** | i18next + react-i18next | 23 / 15 | Multi-language support (EN, TR) |
| **Date** | date-fns | 4 | Date utilities |
| **Reports** | pdfmake, write-excel-file | 0.x / 4 | PDF and Excel files |
| **Testing** | Vitest + Testing Library | 3 / 16 | Unit tests |
| **Mocking** | MSW (Mock Service Worker) | 2 | API mocking |
| **Code Generation** | Orval | 7 | TypeScript types from OpenAPI ([5.5](#55-api-layer)) |
| **Scaffolding** | Plop | 4 | Code template generator |
| **Linting** | ESLint + Prettier + Stylelint | 9 / 3 / 16 | Code quality |
| **SVG** | vite-plugin-svgr | 4 | SVG → React component conversion |

### Infrastructure

| Category | Technology | Purpose |
|----------|-----------|---------|
| **Containerization** | Docker + Docker Compose | Service orchestration |
| **Reverse Proxy** | Nginx | TLS termination, routing, WebSocket proxy |
| **SSL** | OpenSSL (self-signed, `scripts/generate-ssl.sh`) | Automatic self-signed certificate generation |
| **Database** | MongoDB 7 (Replica Set) | Change Streams support via RS |
| **Services on the Mac** | launchd | Keeps the iOS provider, the RemoteXPC tunnel and Appium running |
| **Test Server** | Appium 4 with the XCUITest and UiAutomator2 drivers | iOS and Android tests, Inspector; the versions are in `scripts/install-appium.sh` |

---

## 4. Backend Architecture

### 4.1 Microservice Structure (CLI-Based)

Mercury's backend uses a microservice architecture that lives in a **single monorepo** but runs as **independent processes**. Each service is launched via the `mercury <command>` CLI:

```bash
mercury api --port 3000 --secret=xxx
mercury app --port 3000 --auth-url https://...
mercury provider --adb-host 127.0.0.1 --connect-sub tcp://...
```

This approach is implemented with the **yargs** CLI framework. Each command module exports:
- `command` — Command name
- `describe` — Description (some internal commands have none)
- `builder` — CLI argument definitions
- `handler` — Execution function

The Mercury containers use the same Docker image (launched with different `command`), simplifying deployment. Nginx and MongoDB run from their own images. The iOS provider, its workers and the Samsung TV worker run on the Mac itself, with the same CLI.

On an installed Mac, `~/.mercury-farm/mercury` is another program: the operator command (`scripts/mercuryctl.sh`) with `mercury up`, `mercury update`, `mercury auth` and so on. It does not know the commands above. In a checkout of the project, `node bin/mercury.mjs <command> --help` lists the options of a service.

### 4.2 Service Catalog

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  CORE SERVICES                                  │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ app                   │ Serves the web interface (React)                        │
│ api                   │ REST API, Swagger and MCP; runs the bookings            │
│ auth-*                │ Sign-in: mock, ldap, oauth2, openid or saml2            │
│ websocket             │ Socket.IO connection of the open pages                  │
│ processor             │ Bridge between app and device side; writes the state    │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                 DEVICE SERVICES                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ provider              │ Starts workers for Android devices, LG TVs and Rokus    │
│ device                │ Worker of one Android device or Android TV              │
│ tv-device             │ Worker of one LG TV or Roku                             │
│ ios-provider          │ Starts workers for Apple devices, on the Mac            │
│ ios-device            │ Worker of one iPhone, iPad, Apple TV or simulator       │
│ tizen-device          │ Worker of one Samsung TV, on the Mac                    │
│ vnc-device            │ Worker of one device behind a VNC server                │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                             INFRASTRUCTURE SERVICES                             │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ triproxy              │ ZeroMQ message proxy (PUB/DEALER/PULL)                  │
│ reaper                │ Reports devices whose heartbeats stop                   │
│ groups-engine         │ Keeps the device lists of the groups right              │
│ poorxy                │ Development proxy in place of Nginx                     │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                STORAGE SERVICES                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ storage-temp          │ Keeps uploaded files for a while                        │
│ storage-plugin-apk    │ Serves uploaded APKs and reads their manifest           │
│ storage-plugin-image  │ Serves screenshots, on request in a smaller size        │
│ storage-s3            │ Keeps uploaded files in an S3 bucket                    │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                 DATA MANAGEMENT                                 │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ migrate               │ Creates the collections; corrects groups and quotas     │
│ migrate-to-mongo      │ Copies an old RethinkDB database to MongoDB             │
│ log-mongodb           │ Writes the logs of the device workers to MongoDB        │
├───────────────────────┴─────────────────────────────────────────────────────────┤
│                                  UTILITY TOOLS                                  │
├───────────────────────┬─────────────────────────────────────────────────────────┤
│ doctor                │ Checks Node.js, MongoDB, ZeroMQ, ProtoBuf and ADB       │
│ generate-fake-*       │ Creates test data (device, user, group)                 │
│ generate-service-user │ Creates a service account                               │
│ local                 │ Development: every unit as a process of its own         │
└───────────────────────┴─────────────────────────────────────────────────────────┘
```

The installation does not start `vnc-device`, `poorxy`, `storage-s3`, `migrate-to-mongo`, `log-mongodb` and the utility tools. Start them by hand when you need them.

### 4.3 Messaging Layer (ZeroMQ + Protocol Buffers)

Mercury uses the **ZeroMQ** message queue system for inter-service communication. Two separate **TriProxy** instances handle message routing: one for the app side, one for the device side. The processor connects them.

#### TriProxy Architecture

```
              APP SIDE                                            DEVICE SIDE
┌───────────────┐ ┌────────────────┐                  ┌──────────────────────────────────┐
│ groups-engine │ │ api, websocket │                  │    providers, workers, reaper    │
└───────┬───────┘ └──┬────────▲────┘                  └───────┬────────────────▲─────────┘
        │ PUSH       │ PUSH   │ SUB                           │ PUSH           │ SUB
        ▼            ▼        │                               ▼                │
┌─────────────────────────────┴────┐                  ┌────────────────────────┴─────────┐
│ PULL :7170             PUB :7150 │                  │ PULL :7270             PUB :7250 │
│           TriProxy-App           │                  │           TriProxy-Dev           │
│           DEALER :7160           │                  │           DEALER :7260           │
└─────────────────▲────────────────┘                  └────────────────▲─────────────────┘
                  │                 ┌────────────────┐                 │
                  └────────────────►│   processor    │◄────────────────┘
                                    └────────────────┘
```

A command goes from the app side through the processor to the device side unchanged. The processor also hears everything that the device side sends: it writes the state to MongoDB and passes on what the pages and the API need. Notices about users and groups take the same path: the API, the websocket and the groups engine push them into the device side, and the processor sends them to every page. The groups engine only sends; it hears no messages.

#### ZeroMQ Socket Patterns

| Pattern | Usage |
|---------|-------|
| **PUSH/PULL** | A service hands its message to the proxy |
| **DEALER** | Two-way link between each proxy and the processor |
| **PUB/SUB** | The proxy sends out what comes back from the processor. A service hears only the channels it subscribed to |

#### Protocol Buffers Envelope Structure

All messages are wrapped in an `Envelope`:

```protobuf
message Envelope {
    required google.protobuf.Any message = 2;
    optional string channel = 3;
}
```

Every message goes to a channel: to everyone, to one device or to one user. ZeroMQ carries its name in front of the envelope. The `channel` field of the envelope is set only in requests and names the channel on which the sender waits for the answer. The answer comes as zero or more `TransactionProgressMessage` and one `TransactionDoneMessage` at the end.

### 4.4 Database Layer (MongoDB)

#### Connection Configuration

- **Database:** `mercury` (default, configurable via `MONGODB_DB_NAME`)  
- **Connection:** `MONGODB_PORT_27017_TCP` env variable or `mongodb://127.0.0.1:27017`  
- **Replica Set:** `mercury-rs` (required for Change Streams)

#### Collection Structure

| Collection | Primary Key | Description |
|------------|-------------|-------------|
| `users` | `email` | User profiles and settings |
| `devices` | `serial` | Device states and metadata |
| `groups` | `id` | Device groups and scheduling |
| `teams` | — | Team structures |
| `accessTokens` | `id` | API access tokens |
| `builds` | `id` | Test runs and the results of their scenarios |
| `deviceUsage` | `id` | Who used which device, and for how long |
| `mercuryLogs` | — | Mercury's own warnings and errors of the last week (**Logs** page) |
| `statistics` | — | Events, such as the start and the end of a use |
| `logs` | `id` | Log lines of the device workers; only `log-mongodb` writes them |
| `vncauth` | `password` | VNC passwords; Mercury only reads them |
| `stats` | `id` | Old events that `migrate-to-mongo` copied; Mercury writes to `statistics` |

`migrate` creates the collections that have a primary key here. The others are created when they are first used.

#### Change Streams

MongoDB's **Change Stream** feature is used to monitor device changes in real time. Collections are created with `changeStreamPreAndPostImages` enabled. The groups engine watches `devices`: when a device moves to another group, it corrects the device lists of both groups, releases the device if its user is not in the new group, and tells the open pages.

- **GroupChangeHandler** → Called by the models when a group changes. Gives devices to the group or takes them back, broadcasts via ZMQ
- **UserChangeHandler** → Called by the models when a user changes, broadcasts via ZMQ

Both do nothing in a unit that did not hand its sockets to `db.connect({push, pushdev, channelRouter})`. The API, the websocket and the groups engine do.

#### Groups

A device is in two groups at once:

| Field of the device | Meaning |
|---|---|
| `group.origin`, `group.originName` | The group that the device belongs to: `Common`, or one of class *Bookable* or *Standard* |
| `group.id`, `group.name`, `group.owner`, … | The group that has the device right now: a booking while it runs, otherwise the same group. Its users see and use the device |

A group of any other class (*Once*, *Hourly*, *Daily*, …) is a booking with one or more time windows. The scheduler in the API (`lib/db/handlers/group/scheduler.js`) gives it its devices when a window begins, and gives them back when it ends. `migrate`, which runs at every update, puts devices back where they belong.

#### Model Layer

```
lib/db/
├── index.ts           ← MongoDB connection and ZMQ socket management
├── api.ts             ← Aggregated model API
├── setup.ts           ← Collection and index creation
├── tables.ts          ← Collection definitions
├── adb-keys.js        ← Removes duplicate ADB keys (run by setup.ts)
├── device-names.js    ← Trims stored device names (run by setup.ts)
├── models/
│   ├── all/           ← Model combining all entities
│   ├── build/         ← Test runs and their results
│   ├── device/        ← Device CRUD and state queries
│   ├── group/         ← Group management queries
│   ├── team/          ← Team management
│   ├── usage/         ← Usage sessions
│   └── user/          ← User management
└── handlers/
    ├── group/         ← Called by the models when a group changes; scheduler.js runs the bookings
    └── user/          ← Called by the models when a user changes
```

### 4.5 Authentication

Mercury has five sign-in services. One of them runs; `AUTH_MODE` chooses it:

| Strategy | CLI Command | Usage |
|----------|------------|-------|
| **Mock** | `auth-mock` | Default: anyone signs in with a name and an email (form-based) |
| **LDAP** | `auth-ldap` | Enterprise directory integration |
| **OAuth2** | `auth-oauth2` | Third-party OAuth2 providers |
| **OpenID Connect** | `auth-openid` | OpenID Connect protocol |
| **SAML2** | `auth-saml2` | Enterprise SAML2 SSO |

On an installed Mac, `mercury auth` sets up mock and LDAP. The guide [Sign-in methods](./authentication.md) explains both, and SAML2. OAuth2 and OpenID Connect have no guide; `node bin/mercury.mjs auth-oauth2 --help` and `node bin/mercury.mjs auth-openid --help` list their options.

Authentication flow:
1. A page without a token opens `/auth`; the app service sends the browser on to the sign-in service
2. The sign-in service checks the user
3. It makes a **JWT token**, signed with `MERCURY_SECRET`. The web interface keeps it in `localStorage`; OAuth2, OpenID Connect and SAML2 hand it over as `?jwt=` in the address
4. Token is used in API requests via `Authorization: Bearer <token>` header
5. Socket.IO takes the token in its handshake (`auth.token`), the WebSocket of a device screen as subprotocol: `access_token.${token}`

### 4.6 REST API

- **Framework:** Express.js
- **Documentation:** OpenAPI/Swagger (`/api/v1/docs`) and the [API guide](./API.md)
- **Authentication:** The JWT of a sign-in or an access token, checked by the `accessTokenAuth` middleware. Some operations need an admin
- **Rate Limiting:** Request rate limiting via `express-rate-limit`
- **Error Tracking:** Sentry, when `SENTRY_DSN` is set

Main endpoint groups:
- `/api/v1/devices` — Device listing, details, state updates
- `/api/v1/groups` — Group CRUD, device/user assignment
- `/api/v1/teams`, `/api/v1/team` — Team management
- `/api/v1/users` — User management, admin authorization
- `/api/v1/user` — Current user: profile, reserved devices, access tokens, ADB keys
- `/api/v1/autotests` — Devices for a test run
- `/api/v1/builds` — Test runs and their results
- `/api/v1/usage` — Device usage (admins)
- `/api/v1/stats` — Stores an event in `statistics`
- `/api/v1/logs` — Mercury's warnings and errors (admins)
- `/api/v1/mcp` — MCP endpoint for AI assistants

API calls that act on a device (reserve, connect, install) are passed on as ZeroMQ messages; the API never talks to a device itself. The API also runs the bookings, see [Groups](#groups).

### 4.7 WebSocket Server

Socket.IO-based real-time communication server:

- **JWT in the handshake** (`auth.token`); its user must be in the database
- **Channel-based subscription** system (subscribing to ZMQ messages)
- **Commands to a device** are passed on only for the user who has it. Admins may also end the session of somebody else and send shell commands to every Android device
- Emitted events:
  - `device.change` — Device state changes
  - `user.<target>.users.<action>` — User changes (target: `settings`, `view` or `menu`; action: `created`, `updated` or `deleted`)
  - `user.settings.groups.<action>`, `user.view.groups.<action>` — Group changes
  - `logcat.entry` — Log lines of a device
  - `tx.progress` / `tx.done` — Transaction progress

### 4.8 Automation

Tests, scripts and AI assistants use the same devices as people. Mercury offers them:

| Part | What it does | Guide |
|------|--------------|-------|
| **Appium server** | Runs on the Mac at `127.0.0.1:4723`; Nginx offers it as `http://<MERCURY_DOMAIN>/appium`. The plugin in `lib/appium-plugin/` connects the remote ADB address of a device before a session and disconnects it afterwards | [Mercury's Appium server](./appium-integration.md#mercurys-appium-server) |
| **Appium Inspector** | A plugin of the same server at `/inspector`; the **Inspector** tab of a device opens it | [Inspector in the browser](./appium-integration.md#1-appium-inspector-in-the-browser) |
| **Automation API** | `/api/v1/autotests` reserves devices for a test run, `/api/v1/builds` keeps the runs with their results for the **Builds** page | [Automation API](./automation-api.md#core-automation-endpoints), [Builds page](./automation-api.md#track-runs-in-the-ui-builds-page) |
| **Usage and logs** | For admins: `/api/v1/usage` and the **Usage** page show who used which device, `/api/v1/logs` and the **Logs** page show Mercury's warnings and errors | [Device usage](./API.md#device-usage-admin), [Logs page](./docker-logs.md#the-logs-page) |
| **MCP** | `/api/v1/mcp` offers devices, test runs and usage as tools. Each tool calls the REST API with the token of its user | [MCP tools](./mcp.md#tools) |

How a test reaches a device:
1. The test asks the API for a device. The API sends `GroupMessage` to the worker of the device and waits until the worker has reserved it
2. The API asks the worker for a remote address: an ADB address on Android, a WebDriverAgent address on iOS. The answer to the test calls it `remoteConnectUrl`
3. The test gives the address to Appium, on Android as `appium:udid`, on iOS as `appium:webDriverAgentUrl`
4. The test releases the device, and the worker closes the address

---

## 5. Frontend Architecture

> The web UI is **proprietary** and lives in the private `mercury-ui` repository,
> referenced as a git submodule at `ui/`. The public repo does not contain UI
> source; the prebuilt Docker image already includes the compiled UI.

### 5.1 Application Entry Point and Provider Chain

The application starts with `main.tsx` → `createRootWithProviders()`:

```
<StrictMode>
  <QueryClientProvider>              ← TanStack React Query
    <DIContainerProvider>            ← InversifyJS Container
      <AppWrapper>                   ← Global error toast, refresh on page restore
        <App />                      ← Main application
      </AppWrapper>
    </DIContainerProvider>
    <ReactQueryDevtools />           ← Developer tools
  </QueryClientProvider>
</StrictMode>
```

The sign-in pages of mock and LDAP are pages of their own (`ui/auth/`, `ui/src/roots/`) and start with the same function.

### 5.2 Routing

**Hash Router** is used (`#/devices`, `#/control/:serial`):

| Route | Page | Description |
|-------|------|-------------|
| `/` and `/devices` | DevicesPage | Device list, search, statistics |
| `/control/:serial` | ControlPage | Remote device control: screen and **Dashboard** tab |
| `/control/:serial/info` | ControlPage | **Info** tab: device details |
| `/control/:serial/inspector` | ControlPage | **Inspector** tab: Appium Inspector |
| `/control/:serial/file-explorer` | ControlPage | **Files** tab |
| `/control/:serial/logs` | ControlPage | **Logs** tab |
| `/control/:serial/advanced` | ControlPage | **Advanced** tab |
| `/builds` | BuildsPage | Test runs |
| `/builds/:id` | BuildDetailPage | One test run with its devices and scenarios |
| `/usage` | UsagePage | Device usage (admins) |
| `/log` | LogsPage | Mercury's warnings and errors (admins) |
| `/settings` | SettingsPage | General settings |
| `/settings/keys` | SettingsPage | **Access tokens** and **ADB keys** |
| `/settings/groups` | SettingsPage | Group management |
| `/settings/teams` | SettingsPage | Team management (admins) |
| `/settings/devices` | SettingsPage | Device settings (admins) |
| `/settings/users` | SettingsPage | User management (admins) |
| `/settings/shell` | SettingsPage | Shell commands (admins) |
| `/groups` | GroupsPage | Forwards to `/settings/groups` |
| `/integrations/appium` | AppiumPage | **Appium endpoint** page |
| `/integrations/mcp` | McpPage | **MCP for AI agents** page |

`/settings/usage` forwards to `/usage` and `/integrations` to `/integrations/appium`; any other address opens the device list. All routes are protected with the `<RequireAuth />` guard component.

### 5.3 State Management

Mercury UI uses a **hybrid** state management approach:

#### MobX (Client State)

| Store | Scope | Responsibility |
|-------|-------|---------------|
| `AuthStore` | Global (Singleton) | JWT management, localStorage persistence |
| `DeviceListStore` | Global | Real-time device list via Socket.IO |
| `CurrentUserProfileStore` | Global | Logged-in user information |
| `GlobalToast` | Global | Error notifications |
| `DeviceScreenStore` | Per device | WebRTC, H.264 and MJPEG screen streams and their rendering |
| `DeviceControlStore` | Per device | Device commands, stream quality |
| `DeviceConnection` | Per device | Takes the device; prepares its remote address and the Inspector |
| `ShellControlStore` | Per device | One shell command and its output |

#### TanStack React Query (Server State)

- **MobxQuery** wrapper wraps React Query with MobX atoms
- **MobxMutation** wrapper does the same for mutations
- Type-safe query keys via query key factory
- Retry strategy: 6 retries in production and none in development, exponential backoff (1s → 30s max)

### 5.4 Dependency Injection (InversifyJS)

Two-level DI container architecture:

```
┌────────────────────────────────────────────────────────────────┐
│ Global Container (one for the page)                            │
│                                                                │
│ • DeviceListStore, CurrentUserProfileStore                     │
│ • GroupService, SettingsService, AccessTokenService            │
│ • AdbKeyService, LogsTrackerService, DeviceDisconnection       │
│ • UserSettingsService, GroupSettingsService                    │
│ • TeamSettingsService, DeviceSettingsService                   │
│ • ShellSettingsService                                         │
│ • Factory<MobxQuery>, Factory<MobxMutation>                    │
│ • Factory<TransactionService>                                  │
│                                                                │
│ ┌────────────────────────────────────────────────────────────┐ │
│ │ Device Container (one per device)                          │ │
│ │ createDeviceContainer(serial)                              │ │
│ │                                                            │ │
│ │ • serial (constant value)                                  │ │
│ │ • DeviceConnection, DeviceBySerialStore                    │ │
│ │ • DeviceScreenStore, DeviceControlStore, ScalingService    │ │
│ │ • TouchService, KeyboardService, ShellControlStore         │ │
│ │ • InfoService, LogcatService, SaveLogsService              │ │
│ │ • FileExplorerService, PortForwardingService               │ │
│ │ • ApplicationInstallationService, LinkOpenerStore          │ │
│ │ • BookingService, DeviceLifecycleService                   │ │
│ └────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────┘
```

A binding that the device container does not have comes from the global container. The `@deviceConnectionRequired()` decorator only marks a service that needs a device connection; nothing checks the mark.

### 5.5 API Layer

```
ui/src/api/
├── mercury-api/                 ← REST API (/api/v1)
│   ├── mercury-api-client.ts    ← Axios instance + interceptors
│   ├── routes.ts                ← Endpoint path definitions
│   ├── index.ts                 ← API functions (getListDevices, getGroups, etc.)
│   └── types.ts                 ← Request/response types
├── mercury/                     ← File upload and download (/s/)
│   ├── mercury-client.ts        ← Axios instance + interceptors
│   ├── routes.ts                ← Endpoint path definitions
│   ├── index.ts                 ← API functions (uploadFile, getManifest, etc.)
│   └── types.ts                 ← Request/response types
├── auth/
│   ├── auth-client.ts           ← Auth API requests
│   ├── routes.ts                ← Auth endpoints
│   ├── index.ts                 ← API functions of the sign-in pages
│   └── types.ts                 ← Request/response types
├── socket.ts                    ← Socket.IO client configuration
└── interceptors.ts              ← Token attachment, sign-out on 401, error extraction
```

**Interceptor Chain:**
1. **Request:** `attachTokenOnRequest` → Adds JWT token to header
2. **Response (error):** `logoutOnErrorResponse` → Signs the user out on 401
3. **Response (error):** `extractMessageOnErrorResponse` → Sends error message to toast

**API types:** The TypeScript types of the API are in `src/generated/types/`. Orval can write them from the backend's OpenAPI spec (`lib/units/api/swagger/api_v1.yaml`), but they are kept by hand: a fresh run changes many files.

### 5.6 Component Organization

```
ui/src/components/
├── app/                         ← Main application shell
│   ├── app.tsx                  ← Router integration
│   └── app-router/              ← Route definitions + auth guard
│
├── layouts/
│   └── main-layout.tsx          ← Frame of every page
│
├── shell/                       ← Sidebar, page header, user menu, notices
│
├── views/ (Page Components)
│   ├── devices-page/            ← Device list + statistics
│   ├── control-page/            ← Remote control (screen + device tabs)
│   ├── builds-page/             ← Test runs
│   ├── usage-page/              ← Device usage
│   ├── logs-page/               ← Mercury's warnings and errors
│   ├── settings-page/           ← Settings
│   ├── groups-page/             ← Forwards to the groups in Settings
│   ├── appium-page/             ← Appium endpoint
│   ├── mcp-page/                ← MCP for AI agents
│   └── auth/                    ← Sign-in pages (LDAP, Mock)
│
├── ui/ (Shared Components)
│   ├── device/device-screen/    ← Live screen of a device
│   ├── settings-tabs/           ← General, Keys, Groups, Teams, Users, Devices, Shell tabs
│   └── modals/                  ← Modal dialogs
│
├── ds/ (Base Components)        ← Button, field, menu, modal, popover, spinner and more
│
└── lib/ (Infrastructure Components)
    ├── conditional-render/      ← Conditional rendering
    ├── error-fallback/          ← Error boundary component
    └── error-toast/             ← Global error toast
```

### 5.7 Internationalization (i18n)

- **Supported Languages:** English (en), Turkish (tr)
- **Library:** i18next + react-i18next + i18next-browser-languagedetector
- **Translation Loading:** Via HTTP backend from `/locales/{lang}/translation.json` files
- **Language Detection Order:** localStorage → cookie → default (en)

---

## 6. Device Lifecycle

### 6.1 Android Device Flow

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ ADB server                                                                     │
│ Lists the device: USB, or the network after `adb connect`                      │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Provider                                                                       │
│ ADBObserver asks the ADB server every 3 s and finds the device                 │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceIntroductionMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ Saves the device in the database (present: true, ready: false)                 │
│ The reaper hears the message too and watches the heartbeats from now on        │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceRegisteredMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Provider                                                                       │
│ fork(): one worker for the device, with two ports of its own (ResourcePool)    │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Device Worker (Android)                                                        │
│ Loads its plugins (syrup dependency injection), among them:                    │
│ • heartbeat   Sends a heartbeat every 10 s                                     │
│ • stream      Screen: scrcpy H.264, minicap MJPEG as the fallback              │
│ • touch       Minitouch input simulation                                       │
│ • service     STF Service APK management                                       │
│ • shell       ADB shell access                                                 │
│ • install     APK install/uninstall                                            │
│ • logcat      Log streaming                                                    │
│ • connect     Remote ADB address while the device is reserved                  │
│ • forward     Port forwarding                                                  │
│ • group       Ownership: one user at a time                                    │
│ • solo        Channel of the device; says when it is ready                     │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceReadyMessage (all plugins are loaded)
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ ready: true. The device is READY FOR USE                                       │
└────────────────────────────────────────────────────────────────────────────────┘
```

### 6.2 iOS Device Flow

```
┌────────────────────────┐  ┌────────────────────────┐  ┌────────────────────────┐
│        usbmuxd         │  │         simctl         │  │       devicectl        │
│ iPhone, iPad over USB  │  │   booted simulators    │  │    paired Apple TVs    │
└───────────┬────────────┘  └───────────┬────────────┘  └───────────┬────────────┘
            │                           │                           │
            ▼                           ▼                           ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ iOS Provider                                                                   │
│ Runs on the Mac, outside Docker. Forwards the ports of WebDriverAgent          │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceIosIntroductionMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Processor                                                                      │
│ Saves the device and answers, as for Android                                   │
└─────────┬──────────────────────────────────────────────────────────────────────┘
          │ DeviceRegisteredMessage
          ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ iOS Provider                                                                   │
│ fork(): one worker for the device. The worker reads the version and chooses:   │
└──────────────────┬─────────────────────────────────────────┬───────────────────┘
                   │                                         │
                   ▼                                         ▼
┌──────────────────────────────────────┐  ┌──────────────────────────────────────┐
│ Native worker                        │  │ WebDriverAgent worker                │
│ iOS and tvOS 27+, iOS simulators     │  │ Below 27, tvOS simulators            │
│                                      │  │ and versions that cannot be read     │
│ native      touch, keys, buttons     │  │ wda         touch, keys, buttons     │
│ stream      H.264 screen             │  │ wdaStream   MJPEG turned into H.264  │
│ simulator   folds the iPhone Duo     │  │                                      │
└──────────────────┬───────────────────┘  └──────────────────┬───────────────────┘
                   ▼                                         ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│ Plugins of both workers                                                        │
│ heartbeat, solo, info, connect, group, storage, devicelog, install, reboot,    │
│ clipboard, filesystem                                                          │
│ DeviceReadyMessage: the device is READY FOR USE                                │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **RemoteXPC tunnel:** The screen and the hardware buttons of iPhones and iPads with iOS 27 or later, and the screen and all input of Apple TVs with tvOS 27 or later, go through a RemoteXPC tunnel. The LaunchDaemon `com.mercury.ios-tunnel` keeps it open and runs as root. On these iPhones and iPads, touch and typing do not use the tunnel; they go through the touch input helper (`fastinput-helper`).
- **WebDriverAgent in the native worker:** The worker starts it only for a test, for the Inspector and, on an iPhone or iPad, to read and answer a system alert (the **Alerts** key). In the other worker it runs all the time.
- **Which device takes which path:** see the table in the guide [iOS devices](./ios-setup.md#which-path-does-a-device-use).

### 6.3 Screen Streaming Architecture

```
┌────────────────────┐ ┌────────────────────┐ ┌────────────────────┐ ┌────────────────────┐
│      Android       │ │   iOS, tvOS 27+    │ │      Below 27      │ │   iOS simulator    │
│   scrcpy: H.264    │ │  HEVC through the  │ │  WebDriverAgent:   │ │     Meta idb:      │
│   minicap: MJPEG   │ │  RemoteXPC tunnel  │ │       MJPEG        │ │       H.264        │
└─────────┬──────────┘ └─────────┬──────────┘ └─────────┬──────────┘ └─────────┬──────────┘
          │                      │ to H.264             │ to H.264             │
          ▼                      ▼                      ▼                      ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ Device Worker Process                                                                   │
│ WebSocket server on a port of the device, WebRTC sender                                 │
└─────────┬───────────────────────────────────────────────────────────────┬───────────────┘
          │ WebSocket: H.264 or MJPEG, and the setup of WebRTC            │
          ▼                                                               │
┌──────────────────────────────────────────────────────────────┐          │ WebRTC
│ Nginx (WebSocket Proxy)                                      │          │ H.264, UDP
│                                                              │          │
│ /d/mercury-provider/<port>/      →  provider:port            │          │ Android
│ /d/mercury-ios-provider/<port>/  →  Mac:port                 │          │ 13000-13100
└─────────┬────────────────────────────────────────────────────┘          │ iOS, tvOS
          │ WSS                                                           │ 13101-13200
          ▼                                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ Browser (DeviceScreenStore)                                                             │
│                                                                                         │
│ WebRTC                →  <video>                                                        │
│ H.264 over WebSocket  →  VideoDecoder  →  <canvas>                                      │
│ MJPEG over WebSocket  →  createImageBitmap  →  <canvas>                                 │
│                                                                                         │
│ Reconnect: after 3 s, 6 s, then every 12 s; gives up after 6 attempts                   │
│ Streams pause while the browser tab is hidden                                           │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Who may watch:** the WebSocket accepts only the user who has the device. While a test uses it, everyone who is signed in may watch.
- **Which path the page takes:** for Android it starts with WebRTC and falls back to H.264 over the WebSocket, then to MJPEG. For Apple devices it starts with H.264 over the WebSocket. The native worker has no MJPEG.
- **USB mirroring:** below iOS 27, `IOS_SCREEN_CAPTURE_MODE=auto` or `avcapture` takes the picture from USB screen mirroring (CoreMediaIO, experimental).
- **LG TVs and Rokus** send single pictures and a Samsung TV sends none, see [6.5](#65-simulators-and-tvs). The guide [Screen streaming](./streaming.md) explains the streams and their settings.

### 6.4 Reaper (Cleanup) Mechanism

The Reaper monitors device health using the **TTLSet** data structure:

```
Heartbeat Flow:
  Worker → DeviceHeartbeatMessage → Processor → Reaper: TTLSet.bump(serial)
                                     │
                              30s Timer Reset
                                     │
                  ┌──────────────────┴──────────────────┐
                  │                                     │
           Timer Reset OK                        Timer Expired!
          (device healthy)                     (heartbeat stopped)
                  │                                     │
                  ▼                                     ▼
             Continue...                       DeviceAbsentMessage
                                                        │
                                                        ▼
                                                Processor writes
                                           present: false, owner: null
                                           and ends the usage session.
                                            The open pages are told.
```

When a device is unplugged, its provider sends `DeviceAbsentMessage` without waiting for the reaper.

What happens next:

- **The device is heard again:** `DevicePresentMessage` also goes to the device worker, which tells who uses the device and who has booked it. The open page goes on by itself.
- **After 10 minutes:** the device is deleted from the database, unless somebody gave it a name, a place, a Storage ID, a note, a port or a group of its own.
- **A deleted device is heard again:** the Processor sends `DeleteDevice` to its worker. The worker ends, and the provider registers the device anew.

### 6.5 Simulators and TVs

| Device | Worker | How Mercury finds it | Screen | Guide |
|--------|--------|----------------------|--------|-------|
| Android TV | `device` | ADB: USB, or an address in `MERCURY_ADB_NETWORK_DEVICES` | Live, like an Android phone | [Android TV](./android-setup.md#step-2--prepare-an-android-tv-optional) |
| iOS simulator | `ios-device` | `simctl`, when it is booted on the Mac and `IOS_ALLOW_SIMULATORS` allows it | Live, through Meta idb | [Simulators](./ios-setup.md#simulators-and-the-iphone-duo) |
| Apple TV | `ios-device` | Paired with the Mac and listed in `IOS_APPLE_TVS` | Live, on tvOS 27 or later through the RemoteXPC tunnel, below through WebDriverAgent | [Apple TV](./apple-tv.md) |
| Samsung TV | `tizen-device` | Started with `mercury samsung-tv ADDRESS` | None | [Samsung TV](./smart-tv-tizen.md) |
| LG TV | `tv-device` | Address in `MERCURY_LG_TVS` | Single pictures | [LG TV and Roku](./lg-roku.md) |
| Roku | `tv-device` | Address in `MERCURY_ROKUS` | Single pictures of the app installed from Mercury | [LG TV and Roku](./lg-roku.md) |

The provider starts the `tv-device` workers next to those of the Android devices. The `tizen-device` worker has no provider: it introduces itself and runs as long as the command.

---

## 7. Infrastructure and Deployment

### 7.1 Docker Compose Topology

The containers of `docker-compose-macos.yaml` run in Docker, everything else runs on the Mac itself. The diagram leaves out the prefix `mercury-` of the container names:

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│                          Docker (docker-compose-macos.yaml)                          │
│                                                                                      │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │         nginx          │   │         mongo          │   │       mongosetup       │ │
│ │        80, 443         │   │         27017          │   │       runs once        │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │          ssl           │   │        migrate         │   │          app           │ │
│ │       runs once        │   │       runs once        │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │          auth          │   │          api           │   │       websocket        │ │
│ │          3000          │   │          3000          │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │       processor        │   │         reaper         │   │   api-groups-engine    │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │      triproxy-app      │   │      triproxy-dev      │   │      storage-temp      │ │
│ │    7150, 7160, 7170    │   │    7250, 7260, 7270    │   │          3000          │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
│ ┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐ │
│ │   storage-plugin-apk   │   │  storage-plugin-image  │   │        provider        │ │
│ │          3000          │   │          3000          │   │    12010-12100 TCP     │ │
│ │                        │   │                        │   │    13000-13100 UDP     │ │
│ └────────────────────────┘   └────────────────────────┘   └────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────────────────┐
│                                      macOS Host                                      │
│ ADB server           :5037         The provider reaches the Android devices here     │
│ iOS provider         LaunchAgent   Starts the workers of the Apple devices           │
│ RemoteXPC tunnel     LaunchDaemon  For iOS and tvOS 27 or later                      │
│ Appium               LaunchAgent   Tests and the Inspector, 127.0.0.1:4723           │
│ Samsung TV worker    Terminal      Optional                                          │
│ Tools                              Xcode, WebDriverAgent, libimobiledevice, Meta idb │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

`mercury ios-auto` installs the iOS provider, the tunnel and Appium; `mercury appium` installs Appium alone. `mercury samsung-tv ADDRESS` runs the worker of one Samsung TV. See [iOS devices](./ios-setup.md) and [Service logs](./docker-logs.md#service-overview).

#### Startup Order (Dependency Chain)

```
MongoDB → MongoSetup (RS init) → Migrate (schema)
    → All services start in parallel, the reaper after the processor
    → Nginx (after app, auth, api, websocket, provider and the storage services)
SSL certificate generation depends on nothing; Nginx waits until it has finished
```

### 7.2 Nginx Reverse Proxy

| Route Pattern | Target | Description |
|---------------|--------|-------------|
| `/` | mercury-app:3000 | React SPA |
| `/auth/*` | mercury-auth:3000 | Auth pages |
| `/api/*` | mercury-api:3000 | REST API, MCP |
| `/socket.io/*` | mercury-websocket:3000 | Socket.IO |
| `/s/image/*` | mercury-storage-plugin-image:3000 | Screenshots |
| `/s/apk/*` | mercury-storage-plugin-apk:3000 | Uploaded APKs |
| `/s/*` | mercury-storage-temp:3000 | Other uploads and downloads |
| `/d/mercury-provider/<port>/*` | provider:port | Screens of Android devices, LG TVs and Rokus |
| `/d/mercury-ios-provider*/<port>/*` | host:port | Screens of Apple devices, connection of a Samsung TV |
| `/appium/*`, `/inspector` | host:4723 | Appium server and Inspector |
| `/mercury.crt` | — | The certificate, so that a computer can trust it |

Ports 80 and 443 serve the same routes; port 80 does not redirect. While Mercury is starting, Nginx shows a waiting page.

**Performance Settings:**
- Gzip compression enabled
- TCP optimizations (nodelay, nopush, sendfile)
- Upload: 1024MB max body, 2048MB under `/s/` (`storage-temp` itself accepts files up to 1 GB)
- WebSocket timeout: 600s
- Buffering disabled for device screens and Appium (real-time streaming)

### 7.3 SSL/TLS

- **Automatic self-signed certificate** generation: the `mercury-ssl` service runs `scripts/generate-ssl.sh` (OpenSSL) for `MERCURY_DOMAIN`. The certificate is valid for ten years; another domain gets a new one
- TLSv1.2 and TLSv1.3 support
- Certificates mounted to Nginx via Docker volume (`certs`)

### 7.4 Network Topology

- **Docker bridge network:** `mercury` — all containers on this network except `mercury-ssl`
- **Host access:** `host.docker.internal` for container-to-host communication
- **iOS provider:** Runs on host, outside Docker (`host-gateway`)

| Port | Open to | Used by |
|------|---------|---------|
| 80, 443 | Network | Nginx |
| 12010-12100 | Network | Android devices: remote address and screen WebSocket; LG TVs and Rokus: screen WebSocket |
| 13000-13100 UDP | Network | WebRTC video of Android devices |
| 13101-13200 UDP | Network | WebRTC video of Apple devices |
| 28100-28300 | Network; for Apple TVs Mac only | iOS provider: forwarded ports of WebDriverAgent on the devices |
| 28300-28500 | Network | iOS provider: remote address of a device (WebDriverAgent) |
| 28500-28700 | Network | iOS provider: screen WebSocket |
| 28700 and up | Network | Samsung TV workers, three ports per TV |
| 4723 | Mac only | Appium |
| 5037 | Mac only | ADB server; `MERCURY_ADB_DOCKER_ACCESS=true` opens it to the network |
| 7100 | Mac only | `mercury-storage-temp`, for the workers on the Mac |
| 7150, 7160, 7170 | Mac only | ZeroMQ, app side |
| 7250, 7260, 7270 | Mac only | ZeroMQ, device side |
| 27017 | Mac only | MongoDB |
| 42314, 42315 | Mac only | RemoteXPC tunnel |

One iOS provider serves all Apple devices of a Mac. With another number in `IOS_PROVIDER_SHARD`, its ports 28100-28700 move up by 1000 per number ([sharding](./parallel-execution.md#4-ios-sharding-multiple-providers-on-one-host)).

---

## 8. Wire Protocol (Message Types)

The message types are defined with Protocol Buffers in `lib/wire/wire.proto`. These are the most important ones; "Pages" are the open pages of the interface, which hear a message through the `websocket` service.

### Device Lifecycle Messages

| Message | Direction | Description |
|---------|-----------|-------------|
| `DeviceIntroductionMessage` | Provider → Processor → Reaper, Pages | New device registration; a worker without a provider sends it itself |
| `DeviceIosIntroductionMessage` | iOS Provider → Processor → Reaper | iOS device registration |
| `DeviceRegisteredMessage` | Processor → Provider | The device is in the database; its worker may start |
| `DevicePresentMessage` | Reaper → Processor → Pages, Device | Device present; the device answers with its user and booking |
| `DeviceAbsentMessage` | Reaper, Provider or Device → Processor → Reaper, Pages | Device absent |
| `DeviceReadyMessage` | Device → Processor → Pages | Device ready for use |
| `DeviceStatusMessage` | Provider or Device → Processor → Pages | Status update, such as online, preparing or unauthorized |
| `DeviceHeartbeatMessage` | Device → Processor → Reaper | Heartbeat signal; the provider sends it for a device without a worker |
| `DeleteDevice` | Reaper → Processor | Delete a device that is long gone |
| `DeleteDevice` | Processor → Device | The database does not know this device; register again |

### User & Group Messages

| Message | Description |
|---------|-------------|
| `UserChangeMessage` | User data change |
| `GroupChangeMessage` | Group data change |
| `GroupMessage` | Request to the device: reserve yourself for this user |
| `UngroupMessage` | Request to the device: release yourself |
| `JoinGroupMessage` | The device has a user |
| `LeaveGroupMessage` | The user has left the device |
| `JoinGroupByAdbFingerprintMessage` | A computer with an unknown ADB key connects; Mercury looks for the user of the key |

### Event Messages

| Message | Description |
|---------|-------------|
| `AirplaneModeEvent` | Airplane mode change |
| `BatteryEvent` | Battery status |
| `RotationEvent` | Screen rotation |
| `ConnectStartedMessage` | Remote connection started |
| `ConnectStoppedMessage` | Remote connection stopped |
| `TransactionProgressMessage` | Transaction progress |
| `TransactionDoneMessage` | Transaction completed |

### Operation Messages

| Message | Description |
|---------|-------------|
| `InstallMessage` | Application install |
| `UninstallMessage` | Application uninstall |
| `ShellCommandMessage` | Shell command execution |
| `ForwardCreateMessage` | Port forward creation |
| `ScreenCaptureMessage` | Screen capture |

---

## 9. Directory Structure

```
mercury-farm/
│
├── bin/                             # CLI entry points
│   ├── mercury.mjs                  # Main CLI (tsx runner)
│   └── mercury-compat.mjs           # Compatibility layer
│
├── lib/                             # Backend source code
│   ├── cli/                         # CLI command definitions
│   │   ├── index.js                 # Yargs main configuration
│   │   ├── api/                     # API server command
│   │   ├── app/                     # Frontend server command
│   │   ├── auth-mock/               # Mock auth command
│   │   ├── auth-ldap/               # LDAP auth command
│   │   ├── auth-oauth2/             # OAuth2 auth command
│   │   ├── auth-openid/             # OpenID auth command
│   │   ├── auth-saml2/              # SAML2 auth command
│   │   ├── device/                  # Android device command
│   │   ├── ios-device/              # iOS device command
│   │   ├── ios-provider/            # iOS provider command
│   │   ├── provider/                # Android provider command
│   │   ├── processor/               # Message processor command
│   │   ├── reaper/                  # Heartbeat monitor command
│   │   ├── triproxy/                # ZMQ proxy command
│   │   ├── websocket/               # WebSocket server command
│   │   ├── groups-engine/           # Groups engine command
│   │   ├── storage-plugin-apk/      # APK storage command
│   │   ├── storage-plugin-image/    # Image storage command
│   │   ├── storage-s3/              # S3 storage command
│   │   ├── storage-temp/            # Temp storage command
│   │   ├── migrate/                 # DB migration command
│   │   ├── migrate-to-mongo/        # RethinkDB → Mongo migration
│   │   ├── doctor/                  # System health check
│   │   ├── generate-fake-device/    # Test device generator
│   │   ├── generate-fake-user/      # Test user generator
│   │   ├── generate-fake-group/     # Test group generator
│   │   ├── generate-service-user/   # Service account generator
│   │   ├── local/                   # Local development: forks every unit
│   │   ├── log-mongodb/             # MongoDB log writer
│   │   ├── poorxy/                  # Development proxy
│   │   ├── tizen-device/            # Samsung (Tizen) TV command
│   │   ├── tv-device/               # LG TV and Roku command
│   │   └── vnc-device/              # VNC device command
│   │
│   ├── units/                       # Service business logic
│   │   ├── api/                     # REST API (Express + Swagger)
│   │   │   ├── controllers/         # Endpoint handlers
│   │   │   ├── paths/               # Route definitions
│   │   │   ├── swagger/             # OpenAPI specification
│   │   │   ├── helpers/             # Helper functions
│   │   │   └── mcp.js               # MCP endpoint and its tools
│   │   ├── app/                     # SPA server
│   │   ├── auth/                    # Auth strategies
│   │   │   ├── mock.js              # Mock auth
│   │   │   ├── ldap.js              # LDAP auth
│   │   │   ├── oauth2/              # OAuth2 auth
│   │   │   ├── openid.js            # OpenID auth
│   │   │   └── saml2.js             # SAML2 auth
│   │   ├── base-device/             # Base device functionality
│   │   │   ├── plugins/             # Common plugins (heartbeat, group, solo)
│   │   │   └── support/             # ZMQ push/router/connector
│   │   ├── device/                  # Android device
│   │   │   ├── plugins/             # Android worker plugins (screen, touch, shell, etc.)
│   │   │   └── resources/           # Programs for the device (scrcpy, minicap, etc.)
│   │   ├── ios-device/              # iOS device
│   │   │   └── plugins/             # native, WDA, screen, install, clipboard, simulator, etc.
│   │   ├── tizen-device/            # Tizen TV device
│   │   ├── tv-device/               # LG TV and Roku
│   │   ├── vnc-device/              # VNC device
│   │   ├── provider/                # Android device provider
│   │   │   ├── ADBObserver.ts       # ADB connection monitor
│   │   │   ├── network-devices.ts   # Android devices over the network
│   │   │   └── tvs.js               # Finds LG TVs and Rokus, starts their workers
│   │   ├── ios-provider/            # iOS device provider
│   │   ├── processor/               # Central message router
│   │   ├── triproxy/                # ZeroMQ message proxy
│   │   ├── websocket/               # Socket.IO server
│   │   ├── groups-engine/           # Keeps the device lists of the groups right
│   │   ├── reaper/                  # Heartbeat monitor
│   │   ├── storage/                 # Storage services
│   │   ├── poorxy/                  # Development proxy
│   │   ├── ratelimit/               # Request limit of the HTTP services
│   │   └── log/                     # Logging unit
│   │
│   ├── db/                          # Database layer
│   │   ├── index.ts                 # Connection + ZMQ sockets
│   │   ├── api.ts                   # Aggregated model API
│   │   ├── setup.ts                 # Collection/index creation
│   │   ├── tables.ts                # Collection definitions
│   │   ├── models/                  # Data models
│   │   └── handlers/                # Group and user change handlers, booking scheduler
│   │
│   ├── wire/                        # Message protocol
│   │   ├── wire.proto               # Protocol Buffer definitions
│   │   ├── wire.ts                  # Generated from wire.proto (npm run protoc)
│   │   ├── router.ts                # Message router
│   │   ├── util.ts                  # Wire protocol helpers
│   │   ├── transmanager.ts          # Requests that wait for an answer
│   │   └── index.ts                 # Old way to create messages
│   │
│   ├── util/                        # Utility modules
│   │   ├── logger.ts                # Structured logging
│   │   ├── zmqutil.js               # ZeroMQ socket factory
│   │   ├── jwtutil.js               # JWT operations
│   │   ├── ProcessManager.ts        # Process management
│   │   ├── lifecycle.ts             # Process lifecycle
│   │   ├── srv.ts                   # DNS SRV resolution
│   │   ├── lockutil.js              # Distributed locking
│   │   ├── ttlset.ts                # TTL-based set data structure
│   │   └── ...                      # Other utility modules
│   │
│   ├── appium-plugin/               # Mercury plugin of the Appium server
│   └── types/                       # TypeScript type definitions
│
├── ui/                              # Frontend application
│   ├── src/
│   │   ├── api/                     # API clients (Axios, Socket.IO)
│   │   ├── components/              # Pages and components (5.6)
│   │   ├── config/
│   │   │   ├── i18n/                # Language configuration
│   │   │   ├── inversify/           # DI containers
│   │   │   └── queries/             # React Query configuration
│   │   ├── store/                   # MobX stores
│   │   ├── services/                # Business logic services
│   │   ├── lib/
│   │   │   ├── hooks/               # Custom React hooks
│   │   │   ├── theme/               # Light and dark theme
│   │   │   └── utils/               # Utility functions
│   │   ├── roots/                   # Entry points of the sign-in pages
│   │   ├── types/                   # TypeScript types
│   │   ├── constants/               # Constants
│   │   ├── generated/               # API types, kept by hand (5.5)
│   │   └── styles/                  # Global styles
│   ├── auth/                        # Auth HTML pages
│   └── public/                      # Static files, translations in locales/
│
├── WebDriverAgent/                  # Not in git; scripts/fetch-wda.sh downloads it
│   ├── lib/                         # WDA TypeScript library
│   ├── WebDriverAgentLib/           # Objective-C library
│   ├── WebDriverAgentRunner/        # Xcode test runner
│   └── WebDriverAgent.xcodeproj/    # Xcode project
│
├── vendor/                          # Android helpers installed on devices
│   ├── MercuryForward/              # Opens ports on Android devices
│   └── STFService/                  # Android service APK
│
├── scripts/                         # Deployment scripts
│   ├── mercuryctl.sh                # The mercury command of an installed Mac
│   ├── install.sh                   # Installer
│   ├── nginx.conf                   # Nginx configuration
│   ├── variables.env                # Environment variables
│   ├── mongo_setup.sh               # MongoDB RS setup
│   ├── generate-ssl.sh              # Self-signed certificate
│   ├── start-ios-provider.sh        # iOS provider launcher
│   ├── ios-tunnel.sh                # RemoteXPC tunnel for iOS and tvOS 27 or later
│   ├── install-appium.sh            # Managed Appium server
│   ├── start-samsung-tv.sh          # Samsung TV worker launcher
│   └── ...                          # Other helper scripts
│
├── test/                            # Backend tests (node --test) and their stand-ins (test/fakes)
├── examples/                        # Automation examples (Java, Playwright, Ruby)
├── docs/                            # Documentation
├── docker-compose-macos.yaml        # Docker Compose definition
├── Dockerfile                       # Multi-stage Docker image
├── package.json                     # Backend dependencies
└── tsconfig.json                    # TypeScript configuration
```

Every `.ts` file under `lib/` has a compiled `.js` file of the same name next to it, and both are in git. Change the `.ts` file, then run `npm run build`.

---

## 10. Security Architecture

### Authentication and Authorization

| Layer | Mechanism |
|-------|-----------|
| **API Requests** | JWT of a sign-in or access token (`Authorization: Bearer` header) |
| **Socket.IO** | JWT in the handshake |
| **Screen Streaming** | JWT as WebSocket subprotocol + device ownership check. While a test uses the device, everyone who is signed in may watch |
| **Auth Strategies** | Mock, LDAP, OAuth2, OpenID, SAML2 |
| **Rate Limiting** | express-rate-limit in the HTTP services (API, app, auth, storage) |
| **CSRF** | csurf in the `storage-plugin-apk` and `storage-plugin-image` services only |
| **Appium** | No sign-in of its own: anyone who can reach Mercury can use the server |

### Network Security

| Layer | Mechanism |
|-------|-----------|
| **TLS** | TLSv1.2 + TLSv1.3 termination at Nginx. Port 80 serves the same routes without encryption |
| **Internal Network** | Docker bridge network. Of the containers, only Nginx and the Android provider open ports to the network; the iOS provider and the Samsung TV worker open theirs on the Mac ([7.4](#74-network-topology)) |
| **Inter-service** | ZeroMQ TCP, inside the Docker network and on the Mac itself (`127.0.0.1`) |
| **Proxy** | X-Forwarded-For with the address of the caller, for device screens, Socket.IO and Appium |

### Device Security

- A device has one user at a time; its worker refuses a second one
- The `websocket` service passes on only the commands of the user who has the device. Admins may also end the session of somebody else and send shell commands to every Android device
- API calls that act on a device (reserve, connect, install) are passed on as ZeroMQ messages; the API never talks to a device itself
- An Android or iOS device has a remote address only while it is reserved. If its user has registered [ADB keys](./android-setup.md#connect-from-your-own-machine-with-adb), an Android device accepts only these and the key of the Mercury Mac; if not, a computer with an unknown key can connect too. The WebDriverAgent address of an iOS device does not check who connects
- Some ports are open to the network as long as the worker runs, even when nobody has reserved the device, and do not check who connects: the forwarded WebDriverAgent ports of iPhones and iPads (28100-28300; below iOS 27 WebDriverAgent answers there all the time) and the `sdb` port of a [Samsung TV](./smart-tv-tizen.md) (28701, for a second TV 28704)

### Docker Security

- Non-root user (`mercury-user`) for container execution
- Multi-stage build (runtime dependencies only)
- Minimal base image (Node.js on Debian slim)

---

> **Note:** If this document and the code disagree, the code is right.
