# bb-plugin-alice-smart-home

Плагин BB «Умный дом»: панель в левом рейле для света, розеток, групп и сценариев
Умного дома с Алисой. Работает через официальный API Яндекса `api.iot.yandex.net`
с OAuth-токеном (`iot:view`, `iot:control`), который хранится как секрет на сервере.

Опционально подключается слой Quasar: Яндекс Станции, озвучка текста (TTS),
текстовые команды Алисе, транспорт плеера и голосовые уведомления BB.

## Что внутри

- `server.ts` — бэкенд: `rpcContract`, настройки, кэш снимка (2 с) с дедупликацией запросов,
  избранное в `bb.storage.kv`, сигнал `state-changed`, CLI `bb alice-smart-home`.
- `src/shared/schema.ts` — Zod-схемы домена и RPC-контракта (общие для сервера и UI).
- `src/provider/` — адаптер `SmartHomeProvider` и реализация `OfficialYandexProvider`
  (нормализация `/v1.0/user/info`, сериализация действий, маскирование ошибок).
- `src/quasar/` — Quasar: cookie-сессия, облачные сценарии (`cloud.ts`), Realtime WS
  (`realtime.ts`), локальный протокол Glagol по Wi-Fi (`mdns.ts`, `glagol.ts`).
- `src/ui/` — панель и компоненты: сценарии, карточки устройств, групп и Станций,
  слайдеры, цветовые пресеты, онбординг OAuth, секция настроек.
- `app.tsx` — слоты `navPanel` («Умный дом») и `settingsSection` («Подключение к Яндексу»).
- `skills/alice-smart-home/SKILL.md` — инструкция для агентов.

## Возможности

- Свет: включение и выключение, яркость, цветовая температура, RGB/HSV-цвет, сцены Яндекса.
- Розетки и реле: включение и выключение, телеметрия (мощность, напряжение, ток, температура).
- Группы: общие команды для группы устройств.
- Сценарии: быстрый запуск, активные сценарии показываются первыми.
- Станции: карточки с плеером (пауза/воспроизведение, треки, громкость), режим
  подключения (`Wi-Fi` локально или `Облако`), озвучка текста и команды Алисе.
- Realtime: состояние устройств и Станций приходит по WebSocket, пока панель открыта.
- Голосовые уведомления BB на выбранной Станции: завершение треда, ошибка, ожидание ответа.
- Избранное и фильтры: комнаты, категории (`Все`, `Свет`, `Розетки`, `Прочие`), поиск.
- Автообновление с настраиваемым интервалом и обновление по сигналу с сервера.
- Оптимистичное обновление интерфейса с откатом и тостом при ошибке.

## Установка и настройка

```
npm install
bb plugin install .
bb plugin config alice-smart-home set oauthToken "<access_token>"
```

Токен получают так:

1. Создайте приложение на [oauth.yandex.ru/client/new](https://oauth.yandex.ru/client/new)
   с доступами `iot:view` и `iot:control` и Callback URI
   `https://oauth.yandex.ru/verification_code`.
2. Введите Client ID в панели плагина — появится ссылка
   `https://oauth.yandex.ru/authorize?response_type=token&client_id=<ID>`.
3. Перейдите по ссылке и вставьте `access_token` в настройку «OAuth-токен Яндекса».
   Новый токен применяется сразу после сохранения — перезагрузка плагина не нужна.

Настройки плагина:

- `oauthToken` — секрет, только на сервере, во фронтенд и в RPC-ответы не попадает.
- `pollIntervalSec` — период автообновления (сек), `0` выключает опрос, по умолчанию `15`.
- `showOtherDevices` — показывать прочие устройства, по умолчанию `true`.
- `hideOfflineDevices`, `hideSensors` — скрывать оффлайн-устройства и датчики.
- `quasarCookie` — секрет с cookie Яндекса для Quasar (опционально).
- `quasarRealtime` — Realtime по WebSocket при открытой панели, по умолчанию `true`.
- `glagolLocal` — локальное управление Станциями по Wi-Fi, по умолчанию `true`.
- `notifyStationId` — Станция для голосовых уведомлений BB.
- `notifyOnThreadIdle`, `notifyOnThreadFailed`, `notifyOnInteraction` — какие события озвучивать.

### Quasar и Станции

1. Откройте [yandex.ru/iot](https://yandex.ru/iot) в браузере под своим аккаунтом.
2. Скопируйте cookies (расширение *Copy Cookies* в JSON или заголовок `Cookie`
   из DevTools → Network).
3. Вставьте cookie в настройку «Cookie Яндекса (Quasar, опционально)» и нажмите
   «Проверить Quasar» в настройках плагина.

Локальный протокол Glagol ищет Станции через mDNS (`_yandexio._tcp.local`), открывает
`wss://<host>:<port>` с `conversationToken` и слушает пакеты состояния. Реальный формат
ответа использует `requestId` и `state` (`playing`, `volume`, `aliceState`,
`playerState.{title,subtitle,hasNext,hasPrev}`); более старый формат с `id`/`payload`
тоже поддерживается.

## CLI

```
bb alice-smart-home stations [--json]
bb alice-smart-home say <текст...> [--station <id>]
bb alice-smart-home cmd <текст...> [--station <id>]
```

- `stations` — список Станций (`id`, `name`, `online`, `mode`); `--json` для машинного формата.
- `say` — озвучить текст на Станции (TTS).
- `cmd` — отправить текстовую команду Алисе.
- Если `--station` не указан, используется `notifyStationId`; если он пуст — команда
  завершается с кодом `1` и подсказкой.
- Секреты и cookie никогда не попадают в stdout/stderr.

## Проверки

```
npm run typecheck
npm test
bb plugin build
```

Тесты лежат в `tests/`: провайдер (`official-yandex.test.ts`), Quasar/Glagol
(`quasar.test.ts`), серверный контракт и CLI (`server.test.ts`), интерфейс на
`renderSlot` (`app.test.tsx`).

## Архитектура провайдеров

`SmartHomeProvider` (`src/provider/types.ts`) описывает контракт: снимок состояния,
команды устройству и группе, запуск сценария, проверка подключения. `OfficialYandexProvider`
реализует его через официальный API. Quasar-слой подключается отдельно: облачные сценарии
для TTS и команд, Realtime WS для состояния устройств и Glagol WS для локального
управления Станциями. UI читает возможности из `ProviderFeatures`.

## Безопасность

- `oauthToken` и `quasarCookie` объявлены как `secret: true`, читаются только на сервере.
- Токены и cookie не попадают в RPC-ответы, логи, сигналы realtime и тексты ошибок.
- Ошибки апстрима маскируются: 401/403, 429, 5xx, таймауты и сетевые сбои дают понятные
  русские сообщения без деталей запроса.

## Манифест и SDK

Shimmed-пакеты BB (`@get-bb/plugin-sdk`, `react`, `react-dom`, `sonner`, `clsx`,
`tailwind-merge`, `class-variance-authority`, `vaul`, портальные `@radix-ui/*`) объявлены
только в `devDependencies`. В `dependencies` остаются `zod`, `ws` и непортальные
Radix-пакеты (`@radix-ui/react-checkbox`, `@radix-ui/react-slot`), которые BB не шимит.
