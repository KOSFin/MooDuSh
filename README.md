<div align="center">
  <img src="logo_main.png" alt="MooDuSh" width="96" height="96">
  <h1>MooDuSh</h1>
  <p>
    Браузерное расширение для <strong>OpenEdu</strong> и <strong>Moodle</strong>: общая база проверенных ответов,
    виджет «палочки» в Shadow DOM v2, автозаполнение и живые правила парсинга без переустановки.
  </p>

  <p>
    <a href="https://github.com/KOSFin/MooDuSh/releases/latest">
      <img src="https://img.shields.io/github/v/release/KOSFin/MooDuSh?style=flat-square&color=2563eb" alt="GitHub Release">
    </a>
    <a href="https://github.com/KOSFin/MooDuSh/releases">
      <img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/total?style=flat-square&color=16a34a" alt="Downloads">
    </a>
    <a href="https://github.com/KOSFin/MooDuSh/actions/workflows/extension.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/KOSFin/MooDuSh/extension.yml?branch=main&label=CI&style=flat-square" alt="Extension CI">
    </a>
    <img src="https://img.shields.io/badge/Manifest%20V3-Chrome%20%C2%B7%20Yandex%20%C2%B7%20Edge%20%C2%B7%20Brave-475569?style=flat-square" alt="Manifest V3 Chromium">
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT%20with%20Attribution-0f766e?style=flat-square" alt="License">
    </a>
  </p>

  <p>
    <a href="https://t.me/moodush_news">
      <img src="https://img.shields.io/badge/Telegram-@moodush__news-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram-канал @moodush_news">
    </a>
    <a href="https://t.me/paramext_bot">
      <img src="https://img.shields.io/badge/Bot-@paramext__bot-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram-бот @paramext_bot">
    </a>
  </p>

  <p>
    <a href="#возможности">Возможности</a> ·
    <a href="#скриншоты">Скриншоты</a> ·
    <a href="#установка-и-обновление">Установка</a> ·
    <a href="#подключение-за-1-минуту">Подключение</a> ·
    <a href="#режимы-работы-и-горячие-клавиши">Режимы и клавиши</a> ·
    <a href="#обновления-правил-и-приватность">Приватность</a> ·
    <a href="#частые-вопросы-и-ограничения">FAQ</a> ·
    <a href="#для-разработчиков-и-self-host">Разработчикам</a>
  </p>
</div>

---

**MooDuSh** — расширенная версия [SyncShare](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar) на Manifest V3 для комфортной работы с тестами на **OpenEdu** и **Moodle**. Всё, что умеет оригинальный SyncShare для Moodle, сохранено и дополнено полноценной поддержкой OpenEdu с отдельной базой проверенных ответов, защитой от ложных срабатываний и современным интерфейсом.

## Возможности

### OpenEdu

- **Проверенные ответы и резервная статистика** — проверенные решения помечаются отдельно от популярных выборов других студентов и неверных вариантов; похожие формулировки вопросов подсвечиваются с процентом совпадения.
- **Виджет «палочки» Shadow DOM v2** — изолированный от стилей LMS интерфейс: inline-кнопки рядом с каждым вопросом, боковая панель с поиском, фильтрами, массовым применением проверенных ответов и автоматической поддержкой тёмной и светлой темы.
- **Широкая поддержка типов заданий** — одиночный и множественный выбор (`radio` / `checkbox`), текстовые и числовые поля, выпадающие списки, медиа-варианты, таблицы соответствий (`MatchingTable`), задания на сортировку и перетаскивание (`drag-table`, `drag-order`).
- **Гибкая автоматизация** — режимы «Палочка», «Авто-вставка» и «Авто-прохождение» с опциональным автопереходом между разделами, проверкой завершения текущего раздела и настраиваемой задержкой (по умолчанию `1800 мс`). По умолчанию неподтверждённые и похожие ответы не подставляются автоматически.
- **Напоминания о ручных заданиях** — неподдерживаемые блоки (например, эссе или внешние интерактивные модули) автоматически сохраняются в список «Задания для ручного решения», чтобы к ним можно было вернуться позже.
- **Устойчивость к сбоям** — локальный кэш ответов, корректная обработка ошибок валидации (`422`) на уровне отдельного вопроса без поломки всей страницы и бережная обработка лимитов сервера (`429`).

### Moodle

- **Работает сразу, без токена OpenEdu** — достаточно выбрать вариант «Мне нужен только Moodle (без токена)» на экране подключения.
- **Три режима работы** — «Палочка» (подсказка по клику), «Авто-вставка» (заполнение сразу при загрузке или по горячей клавише) и «Авто-прохождение» (автоматическое решение и переход по страницам теста).
- **Полная совместимость с SyncShare** — расширение использует бэкенд Moodle (`syncshare.naloaty.me/api` по умолчанию) и настраиваемую подпись кнопки «Далее».

## Скриншоты

### Интерфейс popup (тёмная и светлая темы)

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/popup-openedu-dark.png" alt="Popup OpenEdu — тёмная тема" width="280"><br>
      <sub><b>OpenEdu</b> · тёмная тема</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/popup-openedu-light.png" alt="Popup OpenEdu — светлая тема" width="280"><br>
      <sub><b>OpenEdu</b> · светлая тема</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/popup-moodle-dark.png" alt="Popup Moodle — настройки и горячие клавиши" width="280"><br>
      <sub><b>Moodle</b> · режимы и клавиши</sub>
    </td>
  </tr>
</table>

### Виджет «палочки» Shadow DOM v2 на странице теста

<p align="center">
  <img src="docs/screenshots/stick-ui-dark.png" alt="Виджет палочки MooDuSh Shadow DOM v2 на OpenEdu" width="840"><br>
  <sub>Inline-кнопки у вопросов и боковая панель с бейджами «Проверено», «Неверный» и «Выбирали»</sub>
</p>

## Установка и обновление

Расширение работает во всех Chromium-браузерах: **Google Chrome**, **Яндекс.Браузер**, **Microsoft Edge**, **Brave**, **Opera**, **Vivaldi**.

### Установка из релиза (рекомендуется)

1. Откройте [последний GitHub Release](https://github.com/KOSFin/MooDuSh/releases/latest) и скачайте архив `moodush-extension.zip`.
2. Распакуйте архив в **постоянную папку** (не удаляйте её после установки — браузер читает расширение оттуда).
3. Откройте страницу расширений в вашем браузере:
   - Chrome / Brave / Vivaldi: `chrome://extensions`
   - Яндекс.Браузер: `browser://extensions`
   - Microsoft Edge: `edge://extensions`
   - Opera: `opera://extensions`
4. Включите **Режим разработчика** (переключатель в правом верхнем углу).
5. Нажмите **Загрузить распакованное расширение** и выберите папку, внутри которой лежит `manifest.json`.
6. Закрепите иконку MooDuSh на панели браузера.

> **Примечание:** если у вас ранее был установлен оригинальный SyncShare из Chrome Web Store, MooDuSh заменит его автоматически (оба расширения используют один ключ Chrome). Весь функционал Moodle сохранится.

### Обновление

- **Если ставили из ZIP:** скачайте свежий `moodush-extension.zip` из [Releases](https://github.com/KOSFin/MooDuSh/releases/latest) и замените файлы в вашей папке расширения (если запускаете свой бэкенд, не забудьте сохранить `.env`).
- **Если ставили через Git или распакованную папку со скриптами:** обновите файлы внешним скриптом из папки расширения:
  - Linux / macOS:
    ```bash
    ./scripts/update.sh
    ```
  - Windows (PowerShell):
    ```powershell
    .\scripts\update.ps1
    ```
- После замены файлов откройте `chrome://extensions`, нажмите кнопку обновления (**↻**) у MooDuSh и перезагрузите вкладку с тестом. Само расширение не перезаписывает файлы на диске из браузера.

## Подключение за 1 минуту

При первом открытии popup расширение попросит принять политику обработки данных на отдельной странице. После этого выберите один из двух вариантов:

### Для OpenEdu (и Moodle)

1. Откройте Telegram-бота **[@paramext_bot](https://t.me/paramext_bot)** и отправьте `/start`.
2. Скопируйте выданный личный Bearer-токен (никому его не передавайте).
3. В popup MooDuSh вставьте токен в поле **Личный токен** и нажмите **Подключить**.

Вернуться к экрану подключения или заменить токен можно в любой момент кнопкой **Токен?** в шапке popup.

### Только Moodle (без токена)

Если OpenEdu вам не нужен, на экране подключения нажмите **Мне нужен только Moodle (без токена)** — расширение сразу переключится на вкладку Moodle и будет готово к работе.

### Команды Telegram-бота `@paramext_bot`

| Команда | Назначение |
|---------|------------|
| `/start` | Регистрация и выдача персонального токена |
| `/token` | Показать текущий токен + кнопка перегенерации |
| `/stats` | Личная статистика: курсы, тесты, вопросы и верные ответы |
| `/help` | Краткая справка по командам и подключению |

## Режимы работы и горячие клавиши

### Режимы OpenEdu

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Показывает inline-кнопку возле каждого вопроса и боковую панель Shadow DOM со статистикой, фильтрами и кнопкой «Применить проверенные». |
| **Авто-вставка** | Автоматически заполняет найденные проверенные ответы. В настройках можно разрешить похожие вопросы, популярные неподтверждённые ответы, автонажатие «Проверить» и поведение при отсутствии ответа (*Остановиться* / *Показать вопрос* / *Перейти дальше*). |
| **Авто-прохождение** | Полностью автоматическое заполнение с опциональным переходом к следующему разделу (в том числе только после выполнения текущего). |

### Режимы Moodle

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Кнопка рядом с каждым вопросом — открывает статистику ответов и позволяет вставить выбранный вариант. |
| **Авто-вставка** | Заполняет ответы на основе статистики сразу при открытии страницы теста (опция «Вставлять ответы после загрузки») или вручную по горячей клавише. |
| **Авто-прохождение** | Решает тест автоматически и переходит по кнопке «Далее» (текст кнопки настраивается, по умолчанию `Следующая страница`; запуск/остановка кнопками **Старт** / **Стоп**). |

### Горячие клавиши по умолчанию

Все сочетания можно переназначить прямо в popup (кликните по полю клавиши и нажмите нужное сочетание).

| Платформа | Действие | Клавиша по умолчанию |
|-----------|----------|----------------------|
| **OpenEdu** | Показать / скрыть виджет палочки | `Alt+S` (`Alt+KeyS`) |
| **Moodle** | Показать / скрыть палочку | `Escape` |
| **Moodle** | Вставить ответы вручную | `Alt+A` (`Alt+KeyA`) |
| **Панель Shadow DOM** | Закрыть открытое меню или панель | `Escape` |

## Обновления правил и приватность

Начиная с версии **3.2.0**, расширение умеет адаптироваться к изменениям вёрстки OpenEdu без срочной переустановки ZIP:

- **Живые декларативные правила (`GET /v2/openedu/rules`)** — сервер отдаёт только JSON-конфигурацию (дополнительные CSS-селекторы, регулярные выражения с валидацией, лимиты, флаги и сервисные уведомления). **Никакой серверный JavaScript не скачивается и не исполняется.**
- **Кэш на 6 часов** — правила кэшируются локально с поддержкой `ETag` (`304 Not Modified`). Если сеть недоступна, используются последние сохранённые или встроенные правила. Принудительно сбросить кэш можно в разделе **Для разработчиков**.
- **Приватность и структурная телеметрия** — для поиска и сохранения решений расширение общается с настроенным бэкендом, авторизуясь вашим локально сохранённым токеном. Если парсер встречает неизвестный тип задания или ошибку применения, может отправляться только ограниченный **обезличенный скелет DOM** (теги, очищенные классы/ID, типы контролов, размеры таблиц) и счётчики результата применения (*полностью*, *частично*, *не применено*).
  - **Никогда не собираются:** ФИО, логины, пароли, cookies, токены, скрипты, стили, тексты вопросов и введённые вами ответы.
  - Email, телефоны, длинные числовые ID, хэши и секретоподобные строки автоматически маскируются; при желании сбор снимков и метрик отключается серверными флагами.

## Частые вопросы и ограничения

### Известные ограничения OpenEdu

Некоторые интерактивные XBlock-задания OpenEdu устроены как внешние приложения или требуют творческого ответа, поэтому не заполняются автоматически:
- `openassessment` (эссе, развёрнутые ответы, взаимооценка),
- `jsinput` (кастомные интерактивные iframe-задания),
- `lti` / `lti_consumer` (внешние тренажёры и стенды),
- `drag-and-drop-v2` и `peerinstruction`.

Когда расширение встречает такой блок, оно сохраняет ссылку на страницу в разделе **Задания для ручного решения**, чтобы вы ничего не пропустили.

### FAQ

<details>
<summary><b>Расширение не показывает ответы на OpenEdu</b></summary>

1. Убедитесь, что вы зарегистрированы в [@paramext_bot](https://t.me/paramext_bot) и вставили актуальный токен в popup (кнопка **Токен?**).
2. Откройте раздел **Для разработчиков -> Диагностика** в popup и проверьте статус **Backend** — должно быть «Подключено к OpenEdu».
3. Проверьте, что OpenEdu отмечен как активная платформа, а не выбран режим «Только Moodle».
</details>

<details>
<summary><b>Кнопки палочки не появляются на странице теста</b></summary>

- Убедитесь, что вы находитесь именно на странице с вопросами теста, а не на странице описания курса.
- Проверьте, что палочка не скрыта горячей клавишей (`Alt+S` в OpenEdu, `Escape` в Moodle).
- Попробуйте обновить страницу (`F5`) и убедитесь, что расширение включено в `chrome://extensions`.
</details>

<details>
<summary><b>Задание не заполнилось, показана ошибка 422 или лимит 429</b></summary>

- **Ответ не применился:** наличие ответа в базе не гарантирует совместимость со всеми нестандартными виджетами — проверьте выбранные варианты и при необходимости заполните вручную.
- **Ошибка 422 (валидация):** возникает, например, у очень больших таблиц соответствий, превышающих лимит вариантов ответа на один вопрос; остальные вопросы на странице продолжают работать.
- **Ошибка 429 (rate limit):** сработала защита от слишком частых запросов — подождите указанное в панели время, кэшированные ответы при этом останутся доступны.
</details>

<details>
<summary><b>Авто-прохождение в Moodle не переходит на следующую страницу</b></summary>

Проверьте поле **Текст кнопки далее** на вкладке **Moodle** в popup — оно должно совпадать с подписью кнопки на сайте вашего вуза (по умолчанию `Следующая страница`).
</details>

<details>
<summary><b>Как подключить свой бэкенд или поменять дополнительные настройки OpenEdu?</b></summary>

Все технические параметры вынесены в закрытый спойлер **Для разработчиков** внизу popup:
- переключение версии OpenEdu API (`V2` / legacy `V1`),
- включение **Использовать свой backend** и ввод собственного URL (с кнопкой **Сбросить URL**),
- задержка автоперехода (мс), обновление активного раздела и обновление после проверки,
- показ резервной статистики, автооткрытие напоминаний, оверлей разметки вопросов, сброс кэша правил и проверка обновлений.
</details>

<details>
<summary><b>Как вернуться на оригинальный SyncShare?</b></summary>

Удалите MooDuSh на странице `chrome://extensions` и установите [оригинальный SyncShare из Chrome Web Store](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar).
</details>

## Для разработчиков и self-host

### Локальная сборка и тесты

Требования: **Node.js 20+** для расширения и **Python 3.12+** для бэкенда.

```bash
git clone https://github.com/KOSFin/MooDuSh.git
cd MooDuSh

# Зависимости и тесты расширения
npm ci
npm test

# Сборка дистрибутива в dist/moodush-extension.zip
npm run build:extension
```

> Локально `npm test` дополнительно прогоняет HTML-страницы из `test-files/*.html`, если эта папка существует. Перед добавлением сырых HAR/HTML их нужно очищать от персональных данных; в CI используются встроенные безопасные фикстуры.

Проверка Python-бэкенда:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r python/requirements.txt pytest pytest-asyncio
python -m compileall -q python/app
pytest -q python/tests
```

<details>
<summary><b>Запуск своего бэкенда через Docker Compose и админ-панель</b></summary>

Бэкенд состоит из **FastAPI** (`python/app`), **PostgreSQL 16** и встроенного **Telegram-бота** (`aiogram`).

```bash
cp env.example .env
# Отредактируйте .env перед запуском!
docker compose up -d --build
```

Обязательно замените значения по умолчанию в `.env`:

```dotenv
POSTGRES_PASSWORD=change_me_postgres
API_TOKEN=change_me_api_token
ADMIN_TOKEN=change_me_admin_password
ADMIN_SECRET_KEY=change_me_long_random_secret
TELEGRAM_BOT_TOKEN=123456:telegram_bot_token
BOT_LINK=https://t.me/paramext_bot
TELEGRAM_CHANNEL_LINK=https://t.me/moodush_news
```

В `docker-compose.yml` порты Postgres и backend по умолчанию не публикуются наружу — подключите обратный прокси (Nginx / Caddy / Traefik) к `backend:8000` либо раскомментируйте `ports` для локальной разработки. Проверка готовности доступна по `GET /healthz`.

**Админ-панель** открывается по адресу `/admin` (вход через форму `/admin/login` с паролем `ADMIN_TOKEN`, cookie-сессией и CSRF-защитой). Доступные разделы:
- `/admin` — общий обзор и ключевые показатели,
- `/admin/metrics` — метрики применения ответов и работы API,
- `/admin/rules` — редактор живых декларативных правил OpenEdu (`/v2/openedu/rules`),
- `/admin/unknown-tasks` — очередь обезличенных снимков неизвестных заданий (с экспортом в JSON `/admin/unknown-tasks.json`),
- `/admin/v2/courses`, `/admin/tests`, `/admin/questions`, `/admin/users` — управление базой курсов, вопросов и пользователей,
- `/admin/logs` — клиентские и серверные логи.

</details>

<details>
<summary><b>GitHub Actions, сборка релизов и переменные репозитория</b></summary>

Workflow [`.github/workflows/extension.yml`](.github/workflows/extension.yml) запускает JS- и Python-тесты, собирает `dist/moodush-extension.zip` (папка `docs/` в ZIP не попадает) и генерирует `dist/release-manifest.json`, а при push в `main`/тег `v*` или ручном `workflow_dispatch` публикует GitHub Release.

**Repository Variables:**

| Variable | Пример | Назначение |
|----------|--------|------------|
| `OPENEDU_API_BASE_URL` | `https://paramext.ruka.me/api` | Публичный URL OpenEdu backend для `js/build_config.js` |
| `MOODLE_API_BASE_URL` | `https://syncshare.naloaty.me/api` | Публичный URL Moodle backend |
| `BOT_LINK` | `https://t.me/paramext_bot` | Ссылка на Telegram-бота для получения токена |
| `UPDATE_CHECK_URL` | `https://paramext.ruka.me/api/v2/update` | Endpoint проверки обновлений |
| `RELEASE_PUBLIC_KEY` | публичный PEM/ключ | Публичный ключ проверки `release-manifest.json` |

**Repository Secrets:**

| Secret | Назначение |
|--------|------------|
| `RELEASE_SIGNING_PRIVATE_KEY` | Приватный ключ подписи `release-manifest.json` |

> Не добавляйте секретные API-токены в build-конфигурацию: всё, что попадает в `js/build_config.js`, открыто видно в файлах расширения.

</details>

<details>
<summary><b>Структура репозитория</b></summary>

```text
MooDuSh/
├── manifest.json                 # Конфигурация расширения (Manifest V3)
├── docker-compose.yml            # PostgreSQL 16 + FastAPI бэкенд
├── env.example                   # Шаблон переменных окружения
├── package.json                  # Скрипты сборки и тестов расширения
├── scripts/
│   ├── build-extension.mjs        # Сборка dist/moodush-extension.zip
│   ├── generate-build-config.mjs  # Генерация js/build_config.js
│   ├── sign-release-manifest.mjs  # Подпись release-manifest.json
│   └── update.sh / update.ps1     # Внешние скрипты обновления
├── js/
│   ├── popup_new.js               # Логика popup-окна
│   ├── platform_settings.js       # Настройки платформ, горячие клавиши, миграции
│   ├── background_worker.js       # Фоновый Service Worker (HTTP, напоминания)
│   ├── openedu_content.js         # Контент-скрипт OpenEdu
│   ├── openedu_parser.js          # Парсер заданий OpenEdu (V2)
│   ├── openedu_shared.js          # Общие утилиты и детектор неподдерживаемых XBlock
│   ├── openedu_rules_client.js    # Клиент и 6-часовой кэш декларативных правил
│   ├── openedu_unknown_capture.js # Обезличенный снимок неизвестных заданий и apply-метрики
│   ├── openedu_reminders.js       # Сохранение заданий для ручного решения
│   ├── openedu_course_api.js      # Работа со структурой курса OpenEdu
│   ├── openedu_network_probe.js   # Перехватчик сетевых ответов OpenEdu (MAIN world)
│   ├── openedu_debug_overlay.js   # Диагностический оверлей разметки
│   ├── ui/moodush_stick_ui.js     # Виджет «палочки» Shadow DOM v2
│   ├── content_logic.js           # Контент-скрипт Moodle
│   ├── quiz_attempt.js            # Попытки и разбор вопросов Moodle
│   ├── quiz_board.js              # Доска вопросов Moodle
│   ├── quiz_overview.js           # Обзор теста Moodle
│   ├── commons.js                 # Общие модули Moodle/SyncShare
│   └── telemetry.js               # Клиентские события и диагностика
├── html/                         # Popup, политика данных, страница напоминаний
├── css/                          # Стили popup и виджетов
├── icons/ & logo_main.png        # Иконки расширения
├── _locales/                     # Локализация (ru, en)
├── python/
│   ├── app/                      # FastAPI API, админ-панель, PostgreSQL, Telegram-бот
│   └── tests/                    # Тесты бэкенда (pytest)
├── tests/                        # Тесты расширения (node:test + jsdom)
└── docs/                         # Превью виджета и скриншоты для README (не входят в ZIP)
```

</details>

## Ссылки и обратная связь

- **Telegram-канал с новостями и релизами:** [@moodush_news](https://t.me/moodush_news)
- **Telegram-бот для получения токена OpenEdu:** [@paramext_bot](https://t.me/paramext_bot)
- **Сообщить об ошибке или предложить фичу:** [GitHub Issues](https://github.com/KOSFin/MooDuSh/issues)

При создании issue укажите платформу (**OpenEdu** / **Moodle**), версию расширения, что именно пошло не так, и по возможности приложите скриншот консоли браузера (`F12 -> Console`).

---

<div align="center">
  <p>Если расширение помогает с тестами — поставьте ⭐ репозиторию!</p>
  <p>
    Распространяется по лицензии <a href="LICENSE">MIT License with Attribution</a>.<br>
    Основано на <a href="https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar">оригинальном SyncShare</a> · Made by MooDuSh Contributors
  </p>
</div>
