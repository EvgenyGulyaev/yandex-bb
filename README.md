# bb-plugin-alice-smart-home

Плагин BB «Умный дом»: панель в левом рейле для света, розеток, групп и сценариев
Умного дома с Алисой, управление Яндекс Станциями, голосовая озвучка ответов тредов BB
и двусторонний голосовой диалог с тредами через приватный навык Яндекс Диалогов.

## Что внутри

- `server.ts` — бэкенд: `rpcContract`, настройки, кэш снимка (2 с) с дедупликацией запросов,
  SWR-кэш онлайн-статусов устройств, подписки тредов и контекст диалога в `bb.storage.kv`,
  сигнал `state-changed`, webhook `POST /alice-dialog`, CLI `bb alice-smart-home`.
- `src/shared/schema.ts` — Zod-схемы домена, уведомлений, диалога и RPC-контракта.
- `src/provider/` — адаптер `SmartHomeProvider` и `OfficialYandexProvider` (`api.iot.yandex.net`).
- `src/quasar/` — Quasar: cookie-сессия (`session.ts`), облачные сценарии и онлайн-статусы
  (`cloud.ts`), Realtime WS (`realtime.ts`), локальный Glagol по Wi-Fi (`mdns.ts`, `glagol.ts`),
  форматирование речи и чанки (`speech-format.ts`), LLM-выжимка (`llm-summary.ts`),
  протокол Яндекс Диалогов v1.0 (`alice-dialog.ts`).
- `src/ui/` — панель «Умный дом», карточки устройств/групп/Станций, компактный Popover выбора
  Станции для треда (`thread-voice.tsx`), секция настроек (`ConnectionSettingsSection.tsx`).
- `app.tsx` — слоты `navPanel`, `settingsSection`, `experimental_threadAction` (шапка + меню),
  `messageAction` («Озвучить на Алисе») и `composer.customize`.
- `skills/alice-smart-home/SKILL.md` — инструкция для агентов BB.

## Возможности

- **Свет, розетки, группы, сценарии**: яркость, цветовая температура, RGB/HSV, сцены,
  телеметрия розеток, избранное, фильтры по комнатам и категориям, скрытие оффлайн и датчиков.
- **Яндекс Станции (Quasar + Glagol)**: плеер (`play/pause/next/prev/volume`),
  режим подключения `Wi-Fi` (локально) или `Облако`, отправка TTS и команд Алисе,
  голосовой ввод в карточке Станции.
- **Озвучка тредов BB на конкретной Станции**:
  - Кнопка **«Алиса»** в шапке треда и иконка **«Я»** в композере открывают компактный Popover:
    можно закрепить каждый диалог за своей онлайн-Станцией или выключить озвучку.
  - 4 формата озвучки (с учётом лимита Quasar v4 — 100 символов на шаг):
    - `summary` — **Кратко** (до 100 симв., 0 токенов);
    - `chunks` — **Чанками** (1–3 куска по ≤100 симв., до ~280 симв., 0 токенов);
    - `llm` — **LLM-выжимка** (≤95 симв. через любой OpenAI-compatible `/chat/completions`,
      мягкий фолбэк в `summary`);
    - `status` — **Только статус треда**.
  - Кнопка **«Озвучить на Алисе»** на каждом ответе ассистента и в меню выделения текста.
- **Двусторонний голосовой диалог (Яндекс Диалоги)**:
  - Голосовая фраза через приватный навык Алисы уходит прямо в последний озвученный/выбранный
    тред BB (`bb.sdk.threads.send`), умеет подтверждать/отклонять `approval`, отвечать на
    `user_question` и выполнять команды *«какой тред»*, *«повтори»*, *«стоп»*, *«выход»*.

---

## Быстрое развёртывание с нуля

### 1. Установка плагина в BB

**Из GitHub (проще всего на новой машине):**
```bash
bb plugin install git:https://github.com/EvgenyGulyaev/yandex-bb.git
```

**Из локального клона (для разработки):**
```bash
git clone https://github.com/EvgenyGulyaev/yandex-bb.git bb-plugin-alice-smart-home
cd bb-plugin-alice-smart-home
npm install
bb plugin build
bb plugin install .
```

### 2. Подключение Умного дома (OAuth)

1. Создайте приложение на [oauth.yandex.ru/client/new](https://oauth.yandex.ru/client/new)
   с доступами `iot:view`, `iot:control` и Callback URI `https://oauth.yandex.ru/verification_code`.
2. Введите Client ID в панели «Умный дом» в BB — появится ссылка авторизации
   `https://oauth.yandex.ru/authorize?response_type=token&client_id=<ID>`.
3. Вставьте полученный `access_token` в настройку **«OAuth-токен Яндекса»** (или через CLI):
   ```bash
   bb plugin config alice-smart-home set oauthToken "<access_token>"
   ```

### 3. Подключение Станций и озвучки (Quasar, опционально)

1. Откройте [yandex.ru/iot](https://yandex.ru/iot) под своим аккаунтом Яндекса.
2. Скопируйте cookies (расширение *Copy Cookies* в JSON или заголовок `Cookie` из DevTools → Network).
3. Вставьте в настройку **«Cookie Яндекса (Quasar, опционально)»** и нажмите **«Проверить Quasar»**.
4. Выберите Станцию для уведомлений в настройках или прямо в любом треде через иконку **«Я»** / кнопку **«Алиса»**.

---

## Двусторонний голосовой диалог (Яндекс Диалоги)

Чтобы отвечать тредам BB голосом с Яндекс Станции (*«Алиса, скажи БиБи: да, продолжай и сделай тесты»*):

- Маршрут плагина: `POST /api/v1/plugins/alice-smart-home/http/alice-dialog` (`auth: "token"`).
- Получите per-plugin токен BB на машине с BB:
  ```bash
  bb plugin token alice-smart-home
  ```
- По умолчанию локальный сервер BB слушает `127.0.0.1:38886` (проверьте `BB_SERVER_URL` или `bb status`).

> **Безопасность:** не проксируйте весь BB в интернет. Открывайте наружу строго один путь `/alice-dialog`,
> защищённый токеном BB + `allowedUserId` Яндекса + опциональным `skillId` навыка.

### Вариант A — Через свой VPS (рекомендуется)

#### 1. Настройте SSH-алиас на машине с BB (`~/.ssh/config`)
```sshconfig
Host my-vps
    HostName <VPS_IP_OR_HOST>
    Port 22
    User <VPS_USER>
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
    ServerAliveInterval 30
    ServerAliveCountMax 3
```
*(Если ключ ещё не добавлен на VPS: `ssh-copy-id -i ~/.ssh/id_ed25519.pub <VPS_USER>@<VPS_IP>`.)*

#### 2. Добавьте проксирование ТОЛЬКО `/alice-dialog` на VPS (нужен домен с валидным HTTPS)

**Nginx** (внутри блока `server { listen 443 ssl ...; server_name alice.example.com; ... }`):
```nginx
location = /alice-dialog {
    proxy_pass http://127.0.0.1:18421/api/v1/plugins/alice-smart-home/http/alice-dialog$is_args$args;
    proxy_http_version 1.1;
    proxy_set_header Host 127.0.0.1;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 10s;
}
```
Примените: `nginx -t && systemctl reload nginx`.

**Caddy** (`Caddyfile`, HTTPS выпишется автоматически):
```caddy
alice.example.com {
    handle /alice-dialog {
        rewrite * /api/v1/plugins/alice-smart-home/http/alice-dialog
        reverse_proxy 127.0.0.1:18421
    }
    respond 404
}
```

#### 3. Поднимите обратный SSH-туннель на машине с BB

**Разовый запуск в терминале:**
```bash
ssh -N -R 127.0.0.1:18421:127.0.0.1:38886 \
  -o BatchMode=yes \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  my-vps
```

**Автозапуск в фоне на macOS (`~/Library/LaunchAgents/app.bb.alice-dialog-tunnel.plist`):**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>app.bb.alice-dialog-tunnel</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/ssh</string>
    <string>-N</string>
    <string>-R</string>
    <string>127.0.0.1:18421:127.0.0.1:38886</string>
    <string>-o</string>
    <string>BatchMode=yes</string>
    <string>-o</string>
    <string>ExitOnForwardFailure=yes</string>
    <string>-o</string>
    <string>ServerAliveInterval=30</string>
    <string>-o</string>
    <string>ServerAliveCountMax=3</string>
    <string>my-vps</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
</dict>
</plist>
```
Запуск агента на macOS:
```bash
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/app.bb.alice-dialog-tunnel.plist
```

### Вариант B — Без VPS (Cloudflare Tunnel)

```bash
brew install cloudflared
cloudflared tunnel --url http://127.0.0.1:38886
```
Для быстрого теста `cloudflared` выдаст временный `https://<random>.trycloudflare.com`
(URL вебхука: `https://<random>.trycloudflare.com/api/v1/plugins/alice-smart-home/http/alice-dialog?token=<TOKEN>`).
Для постоянной работы создайте бесплатный Named Tunnel со своим доменом в Cloudflare Zero Trust
и пробросьте только путь `/api/v1/plugins/alice-smart-home/http/alice-dialog`.

### Проверка вебхука снаружи

```bash
# Без токена — должно вернуть HTTP 401
curl -sS -o /dev/null -w "HTTP %{http_code}\n" -X POST "https://alice.example.com/alice-dialog" \
  -H "Content-Type: application/json" \
  -d '{"version":"1.0","session":{"new":true,"session_id":"t","skill_id":"t","user_id":"t"},"request":{"command":"ping","original_utterance":"ping","type":"SimpleUtterance"}}'

# С токеном — должно вернуть {"response":{"text":"pong",...}}
curl -sS -X POST "https://alice.example.com/alice-dialog?token=$(bb plugin token alice-smart-home)" \
  -H "Content-Type: application/json" \
  -d '{"version":"1.0","session":{"new":true,"session_id":"t","skill_id":"t","user_id":"t"},"request":{"command":"ping","original_utterance":"ping","type":"SimpleUtterance"}}'
```

### Настройка приватного навыка в Яндекс Диалогах (~3 мин)

1. Откройте [dialogs.yandex.ru/developer](https://dialogs.yandex.ru/developer) → **Создать диалог** → **Навык в Алисе**.
2. В разделе **Backend → Webhook URL** укажите:
   ```
   https://alice.example.com/alice-dialog?token=<токен_из_bb_plugin_token>
   ```
3. **Тип доступа**: выберите **Приватный** (модерация не требуется, навык работает только на ваших Станциях).
4. Укажите активационное имя (например, **«БиБи»**), сохраните и опубликуйте.
5. Протестируйте во вкладке **Тестирование** или скажите Станции: *«Алиса, скажи БиБи: какой тред»*.
6. В BB откройте настройки плагина **«Умный дом»** → блок **«Голосовой ответ от Алисы»** → нажмите **«Привязать последний user_id»**, чтобы заблокировать любые чужие аккаунты Яндекса.

### Голосовые команды навыка

- *«Алиса, скажи БиБи: <текст>»* — разово отправить сообщение в активный тред (или подтвердить/отклонить pending `approval` фразами «да», «нет», «разрешаю на сессию»).
- *«Алиса, запусти БиБи»* — открыть диалоговую сессию (можно диктовать несколько фраз подряд).
- *«какой тред»* / *«статус»* — назвать текущий активный тред.
- *«повтори»* — повторить последний озвученный ответ.
- *«стоп»* — остановить текущую генерацию в активном треде.
- *«выход»* / *«хватит»* — завершить сессию.

---

## Настройки плагина

- `oauthToken` (`secret`) — OAuth-токен Умного дома Яндекса.
- `pollIntervalSec` — период автообновления (сек), `0` выключает опрос, по умолчанию `15`.
- `showOtherDevices`, `hideOfflineDevices`, `hideSensors`, `showGroups` — фильтры отображения панели.
- `quasarCookie` (`secret`) — cookie Яндекса для Quasar и Станций.
- `quasarRealtime`, `glagolLocal` — Realtime WS и локальный Glagol по Wi-Fi.
- `notifyStationId`, `notifyScope` (`selected` / `all`), `notifyReplyMode` (`summary` / `chunks` / `llm` / `status`),
  `notifyOnThreadIdle`, `notifyOnThreadFailed`, `notifyOnInteraction` — голосовые уведомления.
- `notifyLlmBaseUrl`, `notifyLlmModel`, `notifyLlmApiKey` (`secret`) — опциональный OpenAI-compatible LLM для режима `llm`.
- `dialogEnabled`, `dialogAllowedUserId`, `dialogSkillId` — приём голосовых команд через Яндекс Диалоги.

## CLI

```bash
bb alice-smart-home stations [--json]
bb alice-smart-home say <текст...> [--station <id>]
bb alice-smart-home cmd <текст...> [--station <id>]
```

## Проверки

```bash
npm run typecheck
npm test
bb plugin build
```

## Безопасность и SDK

- `oauthToken`, `quasarCookie` и `notifyLlmApiKey` объявлены как `secret: true`, читаются только на сервере и не попадают в RPC-ответы, логи, realtime и ошибки.
- Shimmed-пакеты BB (`@get-bb/plugin-sdk`, `react`, `react-dom`, `sonner`, `clsx`,
  `tailwind-merge`, `class-variance-authority`, `vaul`, портальные `@radix-ui/*`) объявлены
  только в `devDependencies`. В `dependencies` остаются `zod`, `ws`, `@radix-ui/react-checkbox` и `@radix-ui/react-slot`.
