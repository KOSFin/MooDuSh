<div align="center">

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg"><img src="docs/assets/hero-light.svg" alt="MooDuSh — OpenEdu &amp; Moodle" width="840" height="104"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-download-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-download-light.svg"><img src="docs/assets/btn-download-light.svg" alt="Скачать MooDuSh ZIP" width="232" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/paramext_bot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-bot-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-bot-light.svg"><img src="docs/assets/btn-bot-light.svg" alt="Токен · @paramext_bot" width="206" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/moodush_news"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-news-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-news-light.svg"><img src="docs/assets/btn-news-light.svg" alt="Канал · @moodush_news" width="212" height="40"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><img src="https://img.shields.io/github/v/release/KOSFin/MooDuSh?style=flat-square&label=Release&color=0f766e" alt="GitHub Release"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/releases"><img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/total?style=flat-square&label=Downloads&color=15803d" alt="Total Downloads"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/actions/workflows/extension.yml"><img src="https://img.shields.io/github/actions/workflow/status/KOSFin/MooDuSh/extension.yml?branch=main&label=CI&style=flat-square" alt="Extension CI"></a></p>

  <p align="center"><a href="#главное"><picture><source media="(prefers-color-scheme: dark)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=dark"><source media="(prefers-color-scheme: light)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light"><img src="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light" alt="Живая статистика базы MooDuSh: проверенные ответы, вопросы, курсы и покрытие" width="840"></picture></a></p>

</div>

## Установка за минуту

1. Скачайте **[`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip)** и распакуйте в постоянную папку (не удаляйте её после установки).
2. Откройте `chrome://extensions` → включите **Режим разработчика** → нажмите **Загрузить распакованное расширение** и выберите папку с `manifest.json`.
3. Получите личный токен в **[@paramext_bot](https://t.me/paramext_bot)** (`/start`), вставьте в окно MooDuSh и нажмите **Войти в MooDuSh**.

<details>
<summary><b>Другие браузеры (Яндекс, Edge, Brave, Opera, Vivaldi), замена SyncShare и обновление</b></summary>

**Страница расширений в Chromium-браузерах:**
- Google Chrome / Brave / Vivaldi: `chrome://extensions`
- Яндекс.Браузер: `browser://extensions`
- Microsoft Edge: `edge://extensions`
- Opera: `opera://extensions`

Закрепите иконку MooDuSh на панели браузера. При первом открытии popup расширение попросит принять политику обработки данных на отдельной странице, после чего откроется единый вход **«Войти в MooDuSh»** сразу для **OpenEdu** и **Moodle V2** (личный Bearer-токен никому не передавайте; сменить или отвязать аккаунт можно в **Настройки → Изменить / Отвязать** без потери настроек платформ). Если в Moodle нужен исключительно классический SyncShare без отправки результатов в базу MooDuSh, откройте **Moodle (`⚙`)**, выберите источник **Только SyncShare** и выключите **Пополнять базу MooDuSh**.

**Замена SyncShare:** если ранее был установлен [оригинальный SyncShare](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar) из Chrome Web Store, MooDuSh заменит его автоматически (оба расширения используют один ключ Chrome). Весь функционал Moodle сохранится.

**Обновление:** при выходе новой версии в popup и панели появляется тихая 1-строчная плашка **Скачать** (скрывается крестиком `×` до следующего релиза).
- **Из ZIP:** скачайте свежий [`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip) из [Releases](https://github.com/KOSFin/MooDuSh/releases/latest) и замените файлы в вашей папке расширения (если запускаете свой бэкенд, сохраните `.env`).
- **Из Git / папки со скриптами:** запустите из папки расширения:
  - Linux / macOS: `./scripts/update.sh`
  - Windows (PowerShell): `.\scripts\update.ps1`
- После замены файлов откройте `chrome://extensions`, нажмите **↻** у MooDuSh и перезагрузите вкладку с тестом (само расширение не перезаписывает файлы на диске из браузера).

</details>

## Главное

- **OpenEdu и Moodle в одном расширении** — независимые тумблеры без «Сделать активным», настройки каждой платформы на отдельной странице (`⚙`) и гибридный Moodle V2 (`Авто / Только MooDuSh / Только SyncShare`).
- **Два вида палочки** — всплывающее окно прямо у вопроса или боковая панель с поиском, фильтрами, изменением размера и массовым применением («Применить пустые» / «Заменить всё»).
- **Составные пропуски и 📷 скриншот** — блоки `[1]..[4]` собираются в одну карточку с кнопкой `✨ 4`, а опциональная кнопка 📷 копирует чистый PNG вопроса в буфер для нейросети без элементов расширения.
- **Автозаполнение и стелс** — режимы «Палочка», «Авто-вставка» и «Авто-прохождение», быстрое скрытие по `Alt+S` и `Esc`, напоминания о ручных заданиях.
- **Живые правила OpenEdu** — обновления парсера прилетают декларативным JSON с сервера без переустановки расширения.

## Интерфейс

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-main-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-main-light.png">
        <img src="docs/screenshots/popup-main-light.png" alt="Главный экран popup MooDuSh v3.4.0" width="255">
      </picture><br>
      <sub><b>Главный экран</b> · 0 дублей, 0 скролла</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-openedu-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-openedu-light.png">
        <img src="docs/screenshots/popup-openedu-light.png" alt="Настройки OpenEdu в popup MooDuSh v3.4.0" width="255">
      </picture><br>
      <sub><b>← OpenEdu</b> · окно, хоткей и 📷 скриншот</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-moodle-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-moodle-light.png">
        <img src="docs/screenshots/popup-moodle-light.png" alt="Настройки Moodle V2 в popup MooDuSh v3.4.0" width="255">
      </picture><br>
      <sub><b>← Moodle</b> · гибрид V2 и 📷 скриншот</sub>
    </td>
  </tr>
</table>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-ui-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-ui-light.png">
    <img src="docs/screenshots/stick-ui-light.png" alt="Боковая панель MooDuSh v3.4.0 с группировкой пропусков" width="820">
  </picture><br>
  <sub>Боковая панель: проверенные ответы, группировка пропусков <code>[1]..[4]</code> с кнопкой <code>✨ 4</code>, поиск, «Применить пустые» и 📷 скриншот</sub>
</p>

<details>
<summary><b>Ещё скриншоты: режим «Всплывающее у вопроса», гибридный Moodle V2 и светлая/тёмная тема Popup</b></summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-popover-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-popover-light.png">
    <img src="docs/screenshots/stick-popover-light.png" alt="Режим Всплывающее у вопроса MooDuSh v3.4.0" width="820">
  </picture><br>
  <sub><b>Всплывающее у вопроса (<code>popover</code>)</b>: поповер рядом с вопросом без боковой панели, счётчик <code>👤 29</code>, неинтерактивный неверный ответ и кнопка 📷 скриншота</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/moodle-v2-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/moodle-v2-light.png">
    <img src="docs/screenshots/moodle-v2-light.png" alt="Единый виджет MooDuSh Stick UI в режиме Moodle V2 Только MooDuSh" width="820">
  </picture><br>
  <sub><b>Гибридный Moodle V2 («Только MooDuSh»)</b>: единый виджет <code>MoodushStickUI</code>, проверенный бесконфликтный ответ <code>👤 22</code> с ручной вставкой, кнопка 📷 скриншота и вопрос без ответа в базе</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-light.png" alt="Главный экран Popup — светлая тема" width="268"><br>
      <sub><b>Главный экран</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-dark.png" alt="Главный экран Popup — тёмная тема" width="268"><br>
      <sub><b>Главный экран</b> · тёмная тема</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-openedu-light.png" alt="Настройки OpenEdu — светлая тема" width="268"><br>
      <sub><b>← OpenEdu</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-openedu-dark.png" alt="Настройки OpenEdu — тёмная тема" width="268"><br>
      <sub><b>← OpenEdu</b> · тёмная тема</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-moodle-light.png" alt="Настройки Moodle — светлая тема" width="268"><br>
      <sub><b>← Moodle</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-moodle-dark.png" alt="Настройки Moodle — тёмная тема" width="268"><br>
      <sub><b>← Moodle</b> · тёмная тема</sub>
    </td>
  </tr>
</table>

</details>

## Подробности и справка

<details>
<summary><b>Режимы работы, горячие клавиши и команды @paramext_bot</b></summary>

### Режимы OpenEdu (`← OpenEdu`)

Виджет `MoodushStickUI` (Shadow DOM v2) поддерживает проверенные ответы (`👤 N`), популярные выборы других студентов («Не проверено»), неинтерактивные неверные варианты (зачёркнутый текст, `×N`), похожие формулировки с процентом совпадения, группировку составных пропусков `[1]..[4]` в одну карточку с кнопкой `Все верные (N)` и `✨ N` без изменения ключей БД V2, реальную отмену (`Отменить`), двусторонний скролл (включая кросс-доменные `apps.openedu.ru` iframe), локальный кэш, обработку `422` на уровне отдельного вопроса и `429` с обратным отсчётом. Поддерживаются `radio`/`checkbox`, текстовые и числовые поля, выпадающие списки, медиа-варианты, таблицы соответствий (`MatchingTable`), сортировка и перетаскивание (`drag-table`, `drag-order`).

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Inline-кнопки `✨ N` у вопросов и выбранное окно ответов: **Боковая панель** *(по умолчанию — список, поиск, фильтры, изменение размера, массовое применение «Применить пустые» / «Заменить всё»)* или **Всплывающее** *(компактный поповер у вопроса без боковой панели)*. |
| **Авто-вставка** | Автоматически заполняет найденные проверенные ответы. Настраиваются **Точность ответов** (*Только проверенные здесь* / *Проверенные + похожие* / *Разрешить популярные без проверки*; по умолчанию неподтверждённые и похожие не подставляются автоматически), **Нажимать «Проверить»** и действие **Если ответа нет** (*Остановиться* / *Показать вопрос* / *Перейти дальше*). |
| **Авто-прохождение** | Автоматическое заполнение и отправка ответов с настройкой **Перехода к разделу** (*Не переходить* / *После выполнения* / *Всегда*) и **Паузой перехода** (по умолчанию `1.8 сек` / `1800 мс`). |

### Режимы Moodle (`← Moodle`)

| Параметр / Режим | Как работает |
|------------------|--------------|
| **Источник ответов** | **Авто (MooDuSh + SyncShare)** *(по умолчанию: выбирает **одного провайдера на всю страницу попытки** — страницы с классическими legacy-типами `multichoice`, `shortanswer`, `match` и др. обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, когда все вопросы на ней кроме эссе и описаний относятся к типам Moodle V2 вне legacy-набора — `ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`)*, **Только MooDuSh** *(единый виджет `MoodushStickUI` и 📷 скриншот на всех поддерживаемых типах Moodle V2)* или **Только SyncShare** *(классический интерфейс SyncShare)*. |
| **Окно ответов MooDuSh** | **Всплывающее** *(по умолчанию — только иконка и выпадающее меню у вопроса)* или **Боковая панель** *(используется, когда страницу попытки обслуживает `MoodushStickUI`: в «Только MooDuSh» и в «Авто» на страницах только с типами Moodle V2 вне legacy-набора)*. |
| **Пополнять базу MooDuSh** | Включён по умолчанию *(работает пока подключён аккаунт, в том числе на `review.php` в режиме «Только SyncShare»)*. Выключите тумблер, чтобы полностью прекратить отправку попыток и результатов Moodle в базу MooDuSh. |
| **Палочка** *(по умолчанию)* | В адаптере Moodle V2 показывает проверенный бесконфликтный ответ с ручной вставкой (для `ordering` и `ddwtos` ответ показывается с пометкой **«Введите вручную»**); в legacy SyncShare открывает статистику SyncShare. |
| **Авто-вставка** *(legacy SyncShare)* | Заполняет ответы по статистике SyncShare сразу при открытии страницы (**Вставлять ответы при открытии**) или вручную по горячей клавише `Alt+A`. |
| **Авто-прохождение** *(legacy SyncShare)* | Решает тест автоматически через `syncshare.naloaty.me/api` и переходит по кнопке «Далее» (текст кнопки настраивается, по умолчанию `Следующая страница`; запуск/остановка кнопками **Старт** / **Стоп** на текущей вкладке). |

> Собственный адаптер **Moodle V2** поддерживает хоткей показа/скрытия (`Alt+S`) и ручную вставку проверенных ответов из виджета палочки (кроме `ordering` и `ddwtos`, где ответ вводится вручную по подсказке **«Введите вручную»**); режимы **Авто-вставка** (`Alt+A`) и **Авто-прохождение** относятся к пути legacy SyncShare.

### Горячие клавиши по умолчанию

Сочетания переназначаются на странице настроек платформы (кликните по полю клавиши и нажмите нужное сочетание; клавиша `Escape` зарезервирована и не может быть назначена именно для двух сочетаний показа/скрытия — **Показать / скрыть палочку** в OpenEdu и **Показать / скрыть** в Moodle).

| Платформа | Действие | Клавиша по умолчанию |
|-----------|----------|----------------------|
| **OpenEdu** | Показать / скрыть палочку полностью (стелс-режим) | `Alt+S` (`Alt+KeyS`) |
| **Moodle** | Показать / скрыть палочку полностью *(Moodle V2 и legacy)* | `Alt+S` (`Alt+KeyS`) |
| **Moodle (legacy SyncShare)** | Вставить ответы вручную *(в режимах Авто-вставка / Авто-прохождение)* | `Alt+A` (`Alt+KeyA`) |
| **Виджет палочки** | Свернуть боковую панель в 3.5px полоску или закрыть поповер | `Escape` |
| **Виджет палочки** | Навигация по ответам и быстрая вставка с клавиатуры | `↑` / `↓` / `Enter`, `1–9` |

### Команды Telegram-бота `@paramext_bot`

| Команда | Назначение |
|---------|------------|
| `/start` | Регистрация, выдача персонального токена и 4 быстрые кнопки: **Скачать расширение**, **Моя статистика**, **Поделиться**, **Канал новостей** |
| `/token` | Показать текущий токен + кнопка **Перегенерировать токен** |
| `/stats` | Личная статистика OpenEdu: курсы, тесты, вопросы, правильные ответы и попытки |
| `/help` | Краткая справка по командам и подключению |

</details>

<details>
<summary><b>Гибридный Moodle V2, живые правила и приватность</b></summary>

- **Живые декларативные правила (`GET /v2/openedu/rules`)** — начиная с v3.2.0 сервер отдаёт только JSON-конфигурацию (дополнительные CSS-селекторы, регулярные выражения с валидацией, лимиты, флаги и сервисные уведомления). **Никакой серверный JavaScript не скачивается и не исполняется.** Правила кэшируются локально на **6 часов** с поддержкой `ETag` (`304 Not Modified`); при отсутствии сети используются последние сохранённые или встроенные правила. Принудительно сбросить кэш можно в **Настройки → Свой сервер и диагностика → Сбросить кэш правил**.
- **Приватность и структурная телеметрия OpenEdu** — для поиска и сохранения решений расширение общается с настроенным бэкендом по локально сохранённому Bearer-токену; при смене адреса сервера в self-host режиме токен **никогда** не переносится на другой origin. Если парсер встречает неизвестный тип задания или ошибку применения, может отправляться только ограниченный **обезличенный скелет DOM** (теги, очищенные классы/ID, типы контролов, размеры таблиц) и счётчики результата применения (*полностью*, *частично*, *не применено*).
  - **Никогда не собираются:** ФИО, логины, пароли, cookies, токены, скрипты, стили, тексты вопросов и введённые вами ответы в структурной телеметрии.
  - Email, телефоны, длинные числовые ID, хэши и секретоподобные строки автоматически маскируются; сбор снимков и метрик отключается серверными флагами.
- **Гибридный Moodle V2 и пассивный first-party сбор (`/api/v3/lms/*`)** — в режиме **Авто** выбирается один провайдер на всю страницу попытки (legacy-типы ведёт SyncShare; страницы, где все вопросы кроме эссе/описаний относятся к типам Moodle V2 вне legacy-набора — `ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`, — ведёт `MoodushStickUI`). Пока подключён аккаунт и включён тумблер **Пополнять базу MooDuSh** *(включён по умолчанию — в том числе для `review.php` в режиме «Только SyncShare»)*, расширение отправляет со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` нормализованное содержимое вопроса, выбранные варианты и признаки оценки для проверки верных ответов (без перехвата сторонних API). Запросы авторизуются вашим Bearer-токеном; на сервере хранится стабильный псевдонимный HMAC-хэш от идентификатора пользователя, а **ФИО, логины, пароли и cookies никогда не собираются**. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.
- **📷 Кнопка скриншота вопроса (opt-in)** — выключена по умолчанию и не добавляется в DOM, пока вы не включите её в настройках платформы (независимо для OpenEdu и Moodle). Запускается только по вашему клику, скрывает все элементы расширения (`0 px` сдвига), обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и кладёт изображение **только в локальный буфер обмена** — на сервер скриншоты не отправляются.

</details>

<details>
<summary><b>Частые вопросы и ограничения (FAQ)</b></summary>

### Известные ограничения OpenEdu

Некоторые интерактивные XBlock-задания OpenEdu устроены как внешние приложения или требуют творческого ответа, поэтому не заполняются автоматически:
- `openassessment` (эссе, развёрнутые ответы, взаимооценка),
- `jsinput` (кастомные интерактивные iframe-задания),
- `lti` / `lti_consumer` (внешние тренажёры и стенды),
- `drag-and-drop-v2` и `peerinstruction`.

При встрече с таким блоком расширение автоматически сохраняет ссылку на страницу в **Настройки → Задания для ручного решения**, чтобы к нему можно было вернуться позже.

### Частые вопросы

- **Расширение не показывает ответы на OpenEdu или Moodle V2.** Убедитесь, что вы зарегистрированы в [@paramext_bot](https://t.me/paramext_bot) и вошли в MooDuSh (статус **Аккаунт подключён** в разделе **Настройки**), нажмите **Проверить** в **Настройки → Свой сервер и диагностика** и проверьте, что нужная платформа включена тумблером на главном экране popup.
- **Кнопки палочки не появляются на странице теста.** Убедитесь, что вы открыли страницу с вопросами (`attempt.php` в Moodle или учебный модуль с тестом в OpenEdu), проверьте стелс-режим (`Alt+S` — если палочка скрыта, в главном окне popup видна полоска **«Палочка скрыта · Показать»**), обновите страницу (`F5`) и проверьте, что расширение включено в `chrome://extensions`.
- **Как переключить «Всплывающее» / «Боковая панель» и включить 📷 скриншот?** Откройте popup MooDuSh и перейдите в настройки нужной платформы (**OpenEdu** / **Moodle** или иконка `⚙`): выберите **Окно ответов** (**Всплывающее** или **Боковая панель**) и при необходимости включите тумблер **Кнопка скриншота вопроса** (настраивается независимо для обеих платформ).
- **Как работает гибридный режим Moodle V2 («Авто (MooDuSh + SyncShare)»)?** В режиме **Авто** выбирается **один провайдер на всю страницу попытки**: страницы с классическими legacy-типами (`multichoice`, `shortanswer`, `match` и др.) обслуживает SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, если все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (`ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`). Для большинства типов Moodle V2 доступна ручная вставка из виджета, а для `ordering` и `ddwtos` ответ показывается с пометкой **«Введите вручную»**. Пока подключён аккаунт и включён **Пополнять базу MooDuSh**, со страниц `attempt.php` и `review.php` отправляются нормализованные вопросы, выбранные варианты и признаки оценки. Чтобы всегда использовать `MoodushStickUI` и 📷 скриншот — выберите **Только MooDuSh**; чтобы оставить только классический SyncShare без отправки данных в MooDuSh — выберите **Только SyncShare** и выключите **Пополнять базу MooDuSh**.
- **Задание не заполнилось, ошибка `422` или лимит `429`.** Нестандартные виджеты иногда требуют ручной проверки; ошибка `422` (валидация) возникает, например, у слишком больших таблиц соответствий, превышающих лимит вариантов ответа на один вопрос (остальные вопросы на странице продолжают работать); при `429` (rate limit) подождите указанное в панели время — кэшированные ответы остаются доступны.
- **Авто-прохождение в Moodle не переходит на следующую страницу.** Откройте **Moodle (`⚙`)** → режим **Авто-прохождение** и проверьте поле **Текст кнопки «Далее»** — оно должно совпадать с подписью кнопки на сайте вашего вуза (по умолчанию `Следующая страница`).
- **Как подключить свой бэкенд или открыть диагностику?** Откройте **Настройки → Свой сервер и диагностика**: там доступны переключение версии OpenEdu API (`V2` / legacy `V1`), свой HTTPS-адрес сервера (или `http://localhost` для разработки) с проверкой доступности и безопасной сменой origin без переноса старого токена, **Подсветить найденные вопросы**, версия MooDuSh, версия правил, проверка обновлений, канал сборки и кнопка **Сбросить кэш правил**. Общие параметры (**Показывать популярные ответы**, **Когда обновлять раздел**) и **Напоминания OpenEdu** находятся на экране **Настройки**.
- **Как вернуться на оригинальный SyncShare?** Удалите MooDuSh на странице `chrome://extensions` и установите [оригинальный SyncShare из Chrome Web Store](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar).
- **Нашли ошибку?** Создайте [GitHub Issue](https://github.com/KOSFin/MooDuSh/issues) и укажите платформу (**OpenEdu** / **Moodle**), версию расширения, описание проблемы и по возможности скриншот консоли браузера (`F12 -> Console`).

</details>

<details>
<summary><b>Для разработчиков и self-host</b></summary>

### Локальная сборка и тесты

Требования: **Node.js 20+** для расширения и **Python 3.12+** для бэкенда.

```bash
git clone https://github.com/KOSFin/MooDuSh.git
cd MooDuSh

# Зависимости, тесты и сборка dist/moodush-extension.zip
npm ci
npm test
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

### Self-host (Docker Compose), админ-панель и публичные метрики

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
```

В `docker-compose.yml` порты Postgres и backend по умолчанию не публикуются наружу — подключите обратный прокси (Nginx / Caddy / Traefik) к `backend:8000` либо раскомментируйте `ports` для локальной разработки. Проверка готовности: `GET /healthz`.

**Админ-панель** (`/admin`, вход через `/admin/login` с паролем `ADMIN_TOKEN`, cookie-сессией и CSRF-защитой):
- `/admin` — общий обзор и ключевые показатели,
- `/admin/metrics` — метрики применения ответов и работы API,
- `/admin/rules` — редактор живых декларативных правил OpenEdu (`/v2/openedu/rules`),
- `/admin/unknown-tasks` — очередь обезличенных снимков неизвестных заданий (экспорт JSON: `/admin/unknown-tasks.json`),
- `/admin/v2/courses`, `/admin/tests`, `/admin/questions`, `/admin/users` — управление базой курсов, вопросов и пользователей,
- `/admin/logs` — клиентские и серверные логи.

**Публичные эндпоинты статистики** *(анонимные агрегаты, кэш 5 мин)*:
- `GET /api/v2/public/stats` — JSON с агрегированными метриками (`verifiedAnswers`, `questions`, `courses`, `tests`, `coveragePercent`, `platforms`, `updatedAt`),
- `GET /api/v2/public/badge/{metric}` — Shields.io endpoint JSON (`verified_answers`, `questions`, `courses`, `tests`, `coverage`),
- `GET /api/v2/public/stats-card.svg?theme=light|dark` — SVG-карточка метрик для README.

### GitHub Actions и переменные репозитория

Workflow [`.github/workflows/extension.yml`](.github/workflows/extension.yml) запускает JS- и Python-тесты, собирает `dist/moodush-extension.zip` (папка `docs/` в ZIP не попадает) и генерирует `dist/release-manifest.json`. При push в ветки `main`/`master` публикация GitHub Release пропускается, если релиз для текущей версии уже существует; push тега `v*` публикует или обновляет релиз, а при ручном запуске `workflow_dispatch` публикацию релиза можно включать или отключать параметром `release`.

| Variable / Secret | Пример / Тип | Назначение |
|-------------------|--------------|------------|
| `OPENEDU_API_BASE_URL` | `https://paramext.ruka.me/api` *(Variable)* | Публичный URL OpenEdu backend для `js/build_config.js` |
| `MOODLE_API_BASE_URL` | `https://syncshare.naloaty.me/api` *(Variable)* | Публичный URL Moodle backend |
| `BOT_LINK` | `https://t.me/paramext_bot` *(Variable)* | Ссылка на Telegram-бота для получения токена |
| `UPDATE_CHECK_URL` | `https://paramext.ruka.me/api/v2/update` *(Variable)* | Endpoint проверки обновлений |
| `RELEASE_PUBLIC_KEY` | публичный PEM/ключ *(Variable)* | Публичный ключ проверки `release-manifest.json` |
| `RELEASE_SIGNING_PRIVATE_KEY` | *Repository Secret* | Приватный ключ подписи `release-manifest.json` |

> Не добавляйте секретные API-токены в build-конфигурацию: всё, что попадает в `js/build_config.js`, открыто видно в файлах расширения.

### Структура репозитория (`v3.4.0`)

```text
MooDuSh/
├── manifest.json                    # Конфигурация расширения (Manifest V3)
├── DESIGN.md                        # Дизайн-система UI v3.4.0+ (токены, геометрия, паттерны)
├── docker-compose.yml               # PostgreSQL 16 + FastAPI бэкенд
├── env.example                      # Шаблон переменных окружения
├── package.json                     # Скрипты сборки и тестов расширения
├── scripts/
│   ├── build-extension.mjs          # Сборка dist/moodush-extension.zip
│   ├── generate-build-config.mjs    # Генерация js/build_config.js
│   ├── sign-release-manifest.mjs    # Подпись release-manifest.json
│   └── update.sh / update.ps1       # Внешние скрипты обновления
├── js/
│   ├── core/
│   │   ├── settings_facade.js       # Единый фасад настроек, валидация URL и порт worker
│   │   ├── lms_v3_client.js         # Транспортный клиент универсального LMS V3 API
│   │   └── lms_v3_worker_bridge.js  # Мост Service Worker для LMS V3 запросов
│   ├── adapters/
│   │   ├── moodle_v2_content.js     # Гибридный контент-скрипт Moodle V2
│   │   ├── moodle_v2_parser.js      # Парсер и applier вопросов Moodle V2
│   │   └── moodle_legacy_gate.js    # Координация режимов Авто / MooDuSh / SyncShare
│   ├── ui/
│   │   ├── moodush_stick_ui.js      # Единый виджет «палочки» Shadow DOM v2 (поповер + панель)
│   │   ├── moodush_screenshot.js    # Клиент 📷 скриншота вопроса (скрытие UI + буфер обмена)
│   │   └── moodush_update_notice.js # Тихое уведомление об обновлении
│   ├── popup_new.js                 # Логика popup-окна (главный экран и подэкраны)
│   ├── platform_settings.js         # Обёртка настроек платформ и миграции
│   ├── background_worker.js         # Service Worker (HTTP, порты настроек/скриншотов, напоминания)
│   ├── openedu_content.js           # Контент-скрипт OpenEdu
│   ├── openedu_parser.js            # Парсер заданий OpenEdu (V2)
│   ├── openedu_shared.js            # Общие утилиты и детектор неподдерживаемых XBlock
│   ├── openedu_rules_client.js      # Клиент и 6-часовой кэш декларативных правил
│   ├── openedu_unknown_capture.js   # Обезличенный снимок неизвестных заданий и apply-метрики
│   ├── openedu_reminders.js         # Сохранение заданий для ручного решения
│   ├── openedu_course_api.js        # Работа со структурой курса OpenEdu
│   ├── openedu_network_probe.js     # Перехватчик сетевых ответов OpenEdu (MAIN world)
│   ├── openedu_debug_overlay.js     # Диагностический оверлей разметки
│   ├── content_logic.js             # Классический контент-скрипт Moodle (SyncShare)
│   ├── quiz_attempt.js              # Попытки и разбор вопросов Moodle (legacy)
│   ├── quiz_board.js                # Доска вопросов Moodle
│   ├── quiz_overview.js             # Обзор теста Moodle
│   ├── commons.js                   # Общие модули Moodle/SyncShare
│   └── telemetry.js                 # Клиентские события и диагностика
├── html/
│   ├── popup/popup_new.html         # Интерфейс popup v3.4.0
│   ├── privacy_policy/index.html    # Политика обработки данных
│   └── reminders.html               # Страница заданий для ручного решения
├── css/
│   ├── popup/popup_new.css          # Стили popup (Astra A + Crisp Sheet, light/dark)
│   └── widgets/                     # Стили Shadow DOM виджета и контекстного меню
├── icons/ & logo_main.png           # Иконки и логотип расширения
├── _locales/                        # Локализация (ru, en)
├── python/
│   ├── app/                         # FastAPI API (V2 + LMS V3), админ-панель, PostgreSQL, бот
│   └── tests/                       # Тесты бэкенда (pytest)
├── tests/                           # Тесты расширения (node:test + jsdom)
└── docs/                            # SVG-ассеты, превью виджета и скриншоты для README (не входят в ZIP)
```

</details>

---

<div align="center">
  <p>Telegram <a href="https://t.me/moodush_news">@moodush_news</a> · Бот <a href="https://t.me/paramext_bot">@paramext_bot</a> · <a href="https://github.com/KOSFin/MooDuSh/issues">GitHub Issues</a> · <a href="DESIGN.md">DESIGN.md</a></p>
  <p>⭐ Помогает с тестами? Поставьте звезду · <a href="LICENSE">MIT License with Attribution</a> · Основано на <a href="https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar">SyncShare</a></p>
</div>
