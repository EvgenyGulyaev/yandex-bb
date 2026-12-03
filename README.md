# bb-plugin-alice-smart-home

Плагин BB «Умный дом»: панель в левом рейле для света, розеток, групп и сценариев
Умного дома с Алисой. Работает через официальный API Яндекса `api.iot.yandex.net`
с OAuth-токеном (`iot:view`, `iot:control`), который хранится как секрет на сервере.

## Что внутри

- `server.ts` — бэкенд: `rpcContract`, настройки, кэш снимка (2 с) с дедупликацией запросов,
  избранное в `bb.storage.kv`, сигнал `state-changed`.
- `src/shared/schema.ts` — Zod-схемы домена и RPC-контракта (общие для сервера и UI).
- `src/provider/` — адаптер `SmartHomeProvider` и реализация `OfficialYandexProvider`
  (нормализация `/v1.0/user/info`, сериализация действий, маскирование ошибок).
- `src/ui/` — панель и компоненты: сценарии, карточки устройств и групп, слайдеры,
  цветовые пресеты, онбординг OAuth, секция настроек.
- `app.tsx` — слоты `navPanel` («Умный дом») и `settingsSection` («Подключение к Яндексу»).
- `skills/alice-smart-home/SKILL.md` — инструкция для агентов.

## Возможности

- Свет: включение и выключение, яркость, цветовая температура, RGB/HSV-цвет, сцены Яндекса.
- Розетки и реле: включение и выключение, телеметрия (мощность, напряжение, ток, температура).
- Группы: общие команды для группы устройств.
- Сценарии: быстрый запуск, активные сценарии показываются первыми.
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

## Проверки

```
npm run typecheck
npm test
bb plugin build
```

Тесты лежат в `tests/`: провайдер (`official-yandex.test.ts`), серверный контракт
(`server.test.ts`) и интерфейс на `renderSlot` (`app.test.tsx`).

## Архитектура провайдеров

`SmartHomeProvider` (`src/provider/types.ts`) описывает контракт: снимок состояния,
команды устройству и группе, запуск сценария, проверка подключения. Сейчас реализован
`OfficialYandexProvider`; неофициальный Quasar-провайдер (cookies/WebSocket/TTS) добавляется
второй реализацией без изменения RPC и UI — UI уже читает возможности из
`ProviderFeatures`.

## Безопасность

- `oauthToken` объявлен как `secret: true`, читается только на сервере.
- Токен не попадает в RPC-ответы, логи, сигналы realtime и тексты ошибок.
- Ошибки апстрима маскируются: 401/403, 429, 5xx, таймауты и сетевые сбои дают понятные
  русские сообщения без деталей запроса.

## Манифест и SDK

Shimmed-пакеты BB (`@get-bb/plugin-sdk`, `react`, `react-dom`, `sonner`, `clsx`,
`tailwind-merge`, `class-variance-authority`, `vaul`, портальные `@radix-ui/*`) объявлены
только в `devDependencies`. В `dependencies` остаются `zod` и непортальные Radix-пакеты
(`@radix-ui/react-checkbox`, `@radix-ui/react-slot`), которые BB не шимит.
