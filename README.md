<div align="center">

  <!-- Hero Banner (GitHub Light & Dark) -->
  <a href="https://github.com/KOSFin/MooDuSh/releases/latest">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
      <img src="docs/assets/hero-light.svg" alt="MooDuSh — расширение для OpenEdu и Moodle" width="840">
    </picture>
  </a>

  <br>

  <!-- Primary & Secondary Action Image-Buttons -->
  <p>
    <a href="https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-download-dark.svg">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-download-light.svg">
        <img src="docs/assets/btn-download-light.svg" alt="Скачать MooDuSh ZIP" width="242" height="46">
      </picture>
    </a>&nbsp;
    <a href="https://t.me/paramext_bot">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-bot-dark.svg">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-bot-light.svg">
        <img src="docs/assets/btn-bot-light.svg" alt="Получить токен в @paramext_bot" width="178" height="46">
      </picture>
    </a>&nbsp;
    <a href="https://t.me/moodush_news">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-news-dark.svg">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-news-light.svg">
        <img src="docs/assets/btn-news-light.svg" alt="Новости и релизы @moodush_news" width="194" height="46">
      </picture>
    </a>&nbsp;
    <a href="https://github.com/KOSFin/MooDuSh/releases">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-releases-dark.svg">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-releases-light.svg">
        <img src="docs/assets/btn-releases-light.svg" alt="Все релизы GitHub" width="144" height="46">
      </picture>
    </a>
  </p>

  <!-- Release, Downloads & Build Status Strip -->
  <p>
    <a href="https://github.com/KOSFin/MooDuSh/releases/latest">
      <img src="https://img.shields.io/github/v/release/KOSFin/MooDuSh?style=flat-square&label=Release&color=0f766e" alt="GitHub Release">
    </a>
    <a href="https://github.com/KOSFin/MooDuSh/releases">
      <img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/total?style=flat-square&label=Downloads&color=15803d" alt="Total Downloads">
    </a>
    <a href="https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip">
      <img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/latest/moodush-extension.zip?style=flat-square&label=Latest%20ZIP&color=0284c7" alt="Latest ZIP Downloads">
    </a>
    <a href="https://github.com/KOSFin/MooDuSh/actions/workflows/extension.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/KOSFin/MooDuSh/extension.yml?branch=main&label=CI&style=flat-square" alt="Extension CI">
    </a>
    <img src="https://img.shields.io/badge/Manifest%20V3-Chromium-475569?style=flat-square" alt="Manifest V3 Chromium">
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT%20with%20Attribution-0f766e?style=flat-square" alt="License">
    </a>
  </p>

  <!-- Quick Navigation -->
  <p>
    <a href="#что-нового-в-v340">v3.4.0</a> ·
    <a href="#возможности">Возможности</a> ·
    <a href="#скриншоты">Скриншоты</a> ·
    <a href="#установка-и-обновление">Установка</a> ·
    <a href="#подключение-за-1-минуту">Подключение</a> ·
    <a href="#режимы-работы-и-горячие-клавиши">Режимы</a> ·
    <a href="#обновления-правил-и-приватность">Приватность</a> ·
    <a href="#частые-вопросы-и-ограничения">FAQ</a> ·
    <a href="#для-разработчиков-и-self-host">Разработчикам</a>
  </p>

  <!-- Live Public Database KPI Card (GitHub Light & Dark) -->
  <p align="center">
    <a href="#возможности">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=dark">
        <source media="(prefers-color-scheme: light)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light">
        <img src="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light" alt="Живая статистика базы MooDuSh: проверенные ответы, вопросы, курсы и покрытие" width="840">
      </picture>
    </a>
  </p>

</div>

---

**MooDuSh** — расширенная версия [SyncShare](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar) на Manifest V3 для комфортной работы с тестами на **OpenEdu** и **Moodle**. Всё, что умеет оригинальный SyncShare для Moodle, сохранено и дополнено полноценной поддержкой OpenEdu, гибридным **Moodle V2**, единым виджетом «палочки» в Shadow DOM v2, защитой от ложных срабатываний и тихим минималистичным интерфейсом ([`DESIGN.md`](DESIGN.md)).

## Что нового в v3.4.0

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Единый чистый Popup без дублей</b><br>
      Один список <code>OpenEdu</code> и <code>Moodle</code> с независимыми тумблерами и кнопкой <code>⚙</code> — настройки каждой платформы вынесены на свой отдельный экран, главный экран помещается без скролла. Единый вход <b>«Войти в MooDuSh»</b> через <code>@paramext_bot</code> сразу для обеих платформ; «Свой сервер и диагностика» аккуратно скрыт внутри Настроек.
    </td>
    <td width="50%" valign="top">
      <b>Два режима окна палочки</b><br>
      Переключайтесь между <b>«Всплывающее»</b> (чистый поповер рядом с вопросом без боковой панели) и <b>«Боковая панель»</b> (изменение размера, поиск, фильтры, двусторонний скролл, включая <code>apps.openedu.ru</code> iframe, и массовое применение «Применить пустые» / «Заменить всё»).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Группировка пропусков <code>[1]..[4]</code> и 📷 скриншот</b><br>
      Составной вопрос с несколькими пропусками отображается одной компактной карточкой и одной кнопкой <code>✨ 4</code> на странице (ключи БД не меняются). Опциональная кнопка <b>📷 скриншота вопроса</b> (включается в настройках платформы) скрывает UI без сдвига страницы и копирует чистый PNG вопроса в буфер обмена для вставки в нейросеть.
    </td>
    <td width="50%" valign="top">
      <b>Гибридный Moodle V2 + обновлённый бот</b><br>
      Три режима источника на странице <code>← Moodle</code>: <b>Авто (MooDuSh + SyncShare)</b> по умолчанию, <b>Только MooDuSh</b> и <b>Только SyncShare</b>. В «Авто» выбирается один провайдер на всю страницу попытки: <code>MoodushStickUI</code> и 📷 скриншот работают в <b>Только MooDuSh</b> или когда все вопросы на странице (кроме эссе/описаний) вне legacy-набора SyncShare; пополнение базы (<code>/api/v3/lms/*</code>) управляется тумблером <b>Пополнять базу MooDuSh</b>.
    </td>
  </tr>
</table>

## Возможности

### OpenEdu

- **Проверенные ответы и резервная статистика** — проверенные решения помечаются зелёным счётчиком подтверждений (`👤 N`) отдельно от популярных выборов других студентов («Не проверено») и неинтерактивных неверных вариантов (зачёркнутый текст, `×N`); похожие формулировки вопросов подсвечиваются с процентом совпадения.
- **Единый виджет «палочки» Shadow DOM v2 (`MoodushStickUI`)** — изолированный от стилей LMS интерфейс в двух режимах (**Всплывающее** и **Боковая панель**): высококонтрастные inline-кнопки `✨ N` у каждого вопроса, ресайзабельная панель с поиском, фильтрами, массовым применением проверенных ответов, реальной отменой (`Отменить`), двусторонним скроллом (включая кросс-доменные `apps.openedu.ru` iframe) и автоматической поддержкой светлой и тёмной темы.
- **Умная группировка составных пропусков `[1]..[4]`** — под-вопросы одного предложения сворачиваются в одну карточку с пронумерованными слотами, общей кнопкой `Все верные (N)` и одной иконкой `✨ N` у начала блока без изменения ключей БД V2.
- **📷 Скриншот вопроса в буфер обмена (opt-in)** — включается в настройках платформы; перед кадром скрывает все элементы расширения (`0 px` сдвига), обрезает PNG вопроса внутри Service Worker и копирует его прямо в буфер обмена.
- **Широкая поддержка типов заданий** — одиночный и множественный выбор (`radio` / `checkbox`), текстовые и числовые поля, выпадающие списки, медиа-варианты, таблицы соответствий (`MatchingTable`), задания на сортировку и перетаскивание (`drag-table`, `drag-order`).
- **Гибкая автоматизация** — режимы **Палочка**, **Авто-вставка** и **Авто-прохождение** с выбором точности ответов, опциональным автонажатием «Проверить», переходом к следующему разделу (в том числе только после выполнения текущего) и настраиваемой паузой перехода (по умолчанию `1.8 сек` / `1800 мс`). По умолчанию неподтверждённые и похожие ответы не подставляются автоматически.
- **Напоминания о ручных заданиях** — неподдерживаемые блоки (например, эссе или внешние интерактивные модули) автоматически сохраняются в список **«Задания для ручного решения»** (в разделе **Настройки**), чтобы к ним можно было вернуться позже.
- **Устойчивость к сбоям** — локальный кэш ответов, корректная обработка ошибок валидации (`422`) на уровне отдельного вопроса без поломки всей страницы, бережная обработка лимитов сервера (`429`) с обратным отсчётом и ненавязчивая 1-строчная плашка о выходе новой версии.

### Moodle (гибридный Moodle V2)

- **Три режима источника ответов:**
  - **Авто (MooDuSh + SyncShare)** *(по умолчанию)* — расширение выбирает **одного провайдера на всю страницу попытки**: страницы с классическими legacy-типами (`multichoice`, `shortanswer`, `match` и др.) обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, когда все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (`ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`).
  - **Только MooDuSh** — единый интерфейс `MoodushStickUI` и 📷 скриншот на всех поддерживаемых Moodle V2 типах вопросов (показывается проверенный бесконфликтный ответ; для большинства типов доступна ручная вставка из виджета, а для `ordering` и `ddwtos` ответ показывается с пометкой **«Введите вручную»**).
  - **Только SyncShare** — классический интерфейс SyncShare.
- **Пассивный first-party сбор в базу MooDuSh** — работает, пока подключён аккаунт и включён тумблер **Пополнять базу MooDuSh** *(включён по умолчанию — включая сбор со страниц `review.php` в режиме «Только SyncShare»)*. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**. Запросы авторизуются вашим Bearer-токеном (бэкенд хранит псевдонимный HMAC-хэш от идентификатора пользователя, без ФИО, логинов, паролей и cookies), а пакеты содержат нормализованное содержимое вопроса, выбранные варианты и признаки оценки для проверки верных ответов.
- **Единая палочка и 📷 скриншот на Moodle** — работают, когда страницу попытки обслуживает адаптер Moodle V2 (в режиме **Только MooDuSh** или в режиме **Авто**, если все вопросы на странице кроме эссе/описаний вне legacy-набора SyncShare): окно **Всплывающее** *(по умолчанию)* или **Боковая панель**, кнопка **📷 скриншота вопроса**, клавиша показа/скрытия `Alt+S` и ручная вставка проверенных ответов (для `ordering` и `ddwtos` — подсказка **«Введите вручную»**).
- **Режимы вставки и совместимость с SyncShare** — **Палочка**, **Авто-вставка** (при открытии страницы или по клавише `Alt+A`) и **Авто-прохождение** с настраиваемой подписью кнопки «Далее» (`Следующая страница` по умолчанию) и поддержкой `syncshare.naloaty.me/api` относятся к пути SyncShare (legacy); собственный адаптер Moodle V2 поддерживает хоткей показа/скрытия (`Alt+S`) и ручную вставку проверенных ответов из виджета палочки (кроме `ordering` и `ddwtos`, где ответ вводится вручную по подсказке **«Введите вручную»**).

## Скриншоты

> Все скриншоты ниже автоматически адаптируются к теме GitHub (светлой или тёмной).

### Главный экран и настройки платформ (Popup `380px`)

<table>
  <tr>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-main-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-main-light.png">
        <img src="docs/screenshots/popup-main-light.png" alt="Главный экран popup MooDuSh v3.4.0" width="268">
      </picture><br>
      <sub><b>Главный экран</b> · 0 дублей, 0 скролла</sub>
    </td>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-openedu-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-openedu-light.png">
        <img src="docs/screenshots/popup-openedu-light.png" alt="Настройки OpenEdu в popup MooDuSh v3.4.0" width="268">
      </picture><br>
      <sub><b>← OpenEdu</b> · окно, хоткей и 📷 скриншот</sub>
    </td>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-moodle-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-moodle-light.png">
        <img src="docs/screenshots/popup-moodle-light.png" alt="Настройки Moodle V2 в popup MooDuSh v3.4.0" width="268">
      </picture><br>
      <sub><b>← Moodle</b> · гибридный источник и 📷 скриншот</sub>
    </td>
  </tr>
</table>

<details>
<summary>Посмотреть светлую и тёмную тему Popup рядом</summary>
<br>
<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-light.png" alt="Главный экран Popup — светлая тема" width="280"><br>
      <sub><b>Главный экран</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-dark.png" alt="Главный экран Popup — тёмная тема" width="280"><br>
      <sub><b>Главный экран</b> · тёмная тема</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-openedu-light.png" alt="Настройки OpenEdu — светлая тема" width="280"><br>
      <sub><b>← OpenEdu</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-openedu-dark.png" alt="Настройки OpenEdu — тёмная тема" width="280"><br>
      <sub><b>← OpenEdu</b> · тёмная тема</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-moodle-light.png" alt="Настройки Moodle — светлая тема" width="280"><br>
      <sub><b>← Moodle</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-moodle-dark.png" alt="Настройки Moodle — тёмная тема" width="280"><br>
      <sub><b>← Moodle</b> · тёмная тема</sub>
    </td>
  </tr>
</table>
</details>

### Режим «Всплывающее у вопроса» (`popover`)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-popover-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-popover-light.png">
    <img src="docs/screenshots/stick-popover-light.png" alt="Режим Всплывающее у вопроса MooDuSh v3.4.0" width="840">
  </picture><br>
  <sub>Чистый поповер рядом с вопросом без боковой панели: проверенный счётчик <code>👤 29</code>, неинтерактивный неверный ответ, кнопка 📷 скриншота и вставка в один клик</sub>
</p>

### Режим «Боковая панель» (`sidebar`) и группировка пропусков `[1]..[4]`

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-ui-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-ui-light.png">
    <img src="docs/screenshots/stick-ui-light.png" alt="Режим Боковая панель MooDuSh v3.4.0 с группировкой пропусков" width="840">
  </picture><br>
  <sub>Составные пропуски <code>[1]..[4]</code> в одной карточке с кнопкой <code>✨ 4</code>, поиск и фильтры, похожий ответ <code>92%</code>, «Применить пустые», 📷 скриншот и стелс <code>Alt+S</code></sub>
</p>

### Гибридный Moodle V2 с единым виджетом `MoodushStickUI`

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/moodle-v2-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/moodle-v2-light.png">
    <img src="docs/screenshots/moodle-v2-light.png" alt="Единый виджет MooDuSh Stick UI в режиме Moodle V2 Только MooDuSh" width="840">
  </picture><br>
  <sub>Единая палочка <code>MoodushStickUI</code> на странице теста Moodle (режим «Только MooDuSh»): проверенный бесконфликтный ответ <code>👤 22</code> с ручной вставкой, кнопка 📷 скриншота и второй вопрос без ответа в базе</sub>
</p>

## Установка и обновление

Расширение работает во всех Chromium-браузерах: **Google Chrome**, **Яндекс.Браузер**, **Microsoft Edge**, **Brave**, **Opera**, **Vivaldi**.

### Установка из релиза (рекомендуется)

1. Скачайте свежий архив [`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip) (или откройте [последний GitHub Release](https://github.com/KOSFin/MooDuSh/releases/latest)).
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

Когда выходит новая версия, в popup и панели появляется тихая 1-строчная плашка со ссылкой **Скачать** (её можно скрыть крестиком `×` до следующего релиза).

- **Если ставили из ZIP:** скачайте свежий [`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip) из [Releases](https://github.com/KOSFin/MooDuSh/releases/latest) и замените файлы в вашей папке расширения (если запускаете свой бэкенд, не забудьте сохранить `.env`).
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

При первом открытии popup расширение попросит принять политику обработки данных на отдельной странице. После этого откроется единый экран **«Войти в MooDuSh»** — один аккаунт сразу работает и для **OpenEdu**, и для **Moodle V2**:

1. Откройте Telegram-бота **[@paramext_bot](https://t.me/paramext_bot)** и отправьте `/start`.
2. Скопируйте выданный личный Bearer-токен (никому его не передавайте).
3. В popup MooDuSh вставьте токен в поле **Личный токен** и нажмите **Войти**.

Изменить токен или отвязать аккаунт можно в любой момент в разделе **Настройки → Изменить / Отвязать** (настройки OpenEdu и Moodle при этом сохраняются). Если в Moodle нужен исключительно классический SyncShare без отправки результатов в базу MooDuSh, откройте **Moodle (`⚙`)**, выберите источник **Только SyncShare** и выключите тумблер **Пополнять базу MooDuSh**.

### Команды Telegram-бота `@paramext_bot`

| Команда | Назначение |
|---------|------------|
| `/start` | Регистрация, выдача персонального токена и 4 быстрые кнопки: **Скачать расширение**, **Моя статистика**, **Поделиться**, **Канал новостей** |
| `/token` | Показать текущий токен + кнопка **Перегенерировать токен** |
| `/stats` | Личная статистика OpenEdu: курсы, тесты, вопросы, правильные ответы и попытки |
| `/help` | Краткая справка по командам и подключению |

## Режимы работы и горячие клавиши

### Режимы OpenEdu (`← OpenEdu`)

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Показывает inline-кнопки `✨ N` у вопросов и выбранное окно ответов: **Боковая панель** *(по умолчанию — список, поиск, фильтры, массовое применение)* или **Всплывающее** *(компактный поповер у вопроса без боковой панели)*. |
| **Авто-вставка** | Автоматически заполняет найденные проверенные ответы. В настройках выбираются **Точность ответов** (*Только проверенные здесь* / *Проверенные + похожие* / *Разрешить популярные без проверки*), **Нажимать «Проверить»** и действие **Если ответа нет** (*Остановиться* / *Показать вопрос* / *Перейти дальше*). |
| **Авто-прохождение** | Полностью автоматическое заполнение и отправка ответов с настраиваемым **Переходом к разделу** (*Не переходить* / *После выполнения* / *Всегда*) и **Паузой перехода** (по умолчанию `1.8 сек`). |

### Режимы Moodle (`← Moodle`)

| Параметр / Режим | Как работает |
|------------------|--------------|
| **Источник ответов** | **Авто (MooDuSh + SyncShare)** *(по умолчанию: выбирает одного провайдера на всю страницу попытки — страницы с классическими legacy-типами ведёт SyncShare, а страницы, где все вопросы кроме эссе/описаний относятся к Moodle V2 вне legacy-набора — `ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`, — ведёт `MoodushStickUI`)*, **Только MooDuSh** *(единый виджет `MoodushStickUI` и 📷 скриншот на всех поддерживаемых типах)* или **Только SyncShare** *(классический интерфейс SyncShare)*. |
| **Окно ответов MooDuSh** | **Всплывающее** *(по умолчанию — только иконка и выпадающее меню у вопроса)* или **Боковая панель** *(используется, когда страницу попытки обслуживает `MoodushStickUI`: в «Только MooDuSh» и в «Авто» на страницах только с типами Moodle V2 вне legacy-набора)*. |
| **Пополнять базу MooDuSh** | Включён по умолчанию *(работает пока подключён аккаунт, в том числе на `review.php` в «Только SyncShare»)*. Выключите тумблер, чтобы полностью прекратить отправку попыток/результатов Moodle в базу MooDuSh. |
| **Палочка** *(по умолчанию)* | Кнопка рядом с вопросом — в адаптере Moodle V2 показывает проверенный бесконфликтный ответ с ручной вставкой (для `ordering` и `ddwtos` — подсказка **«Введите вручную»**); в legacy SyncShare открывает статистику SyncShare. |
| **Авто-вставка** *(legacy SyncShare)* | Заполняет ответы на основе статистики SyncShare сразу при открытии страницы теста (**Вставлять ответы при открытии**) или вручную по горячей клавише (`Alt+A`). |
| **Авто-прохождение** *(legacy SyncShare)* | Решает тест автоматически через SyncShare и переходит по кнопке «Далее» (текст кнопки настраивается, по умолчанию `Следующая страница`; запуск/остановка кнопками **Старт** / **Стоп** на текущей вкладке). |

### Горячие клавиши по умолчанию

Сочетания можно переназначить прямо на странице настроек платформы (кликните по полю клавиши и нажмите нужное сочетание; клавиша `Escape` зарезервирована и не может быть назначена именно для двух сочетаний показа/скрытия — **Показать / скрыть палочку** в OpenEdu и **Показать / скрыть** в Moodle).

| Платформа | Действие | Клавиша по умолчанию |
|-----------|----------|----------------------|
| **OpenEdu** | Показать / скрыть палочку полностью (стелс-режим) | `Alt+S` (`Alt+KeyS`) |
| **Moodle** | Показать / скрыть палочку полностью *(Moodle V2 и legacy)* | `Alt+S` (`Alt+KeyS`) |
| **Moodle (legacy SyncShare)** | Вставить ответы вручную *(в режимах Авто-вставка / Авто-прохождение)* | `Alt+A` (`Alt+KeyA`) |
| **Виджет палочки** | Свернуть боковую панель в 3.5px полоску или закрыть поповер | `Escape` |
| **Виджет палочки** | Навигация по ответам и быстрая вставка с клавиатуры | `↑` / `↓` / `Enter`, `1–9` |

## Обновления правил и приватность

Начиная с версии **3.2.0** (и расширено в **3.4.0**), расширение адаптируется к изменениям вёрстки OpenEdu без срочной переустановки ZIP и строго ограничивает передаваемые данные:

- **Живые декларативные правила (`GET /v2/openedu/rules`)** — сервер отдаёт только JSON-конфигурацию (дополнительные CSS-селекторы, регулярные выражения с валидацией, лимиты, флаги и сервисные уведомления). **Никакой серверный JavaScript не скачивается и не исполняется.**
- **Кэш на 6 часов** — правила кэшируются локально с поддержкой `ETag` (`304 Not Modified`). Если сеть недоступна, используются последние сохранённые или встроенные правила. Принудительно сбросить кэш можно в разделе **Настройки → Свой сервер и диагностика → Сбросить кэш правил**.
- **Приватность и структурная телеметрия** — для поиска и сохранения решений расширение общается с настроенным бэкендом, авторизуясь вашим локально сохранённым токеном. При смене адреса сервера в self-host режиме токен **никогда** не переносится на другой origin. Если парсер встречает неизвестный тип задания или ошибку применения, может отправляться только ограниченный **обезличенный скелет DOM** (теги, очищенные классы/ID, типы контролов, размеры таблиц) и счётчики результата применения (*полностью*, *частично*, *не применено*).
  - **Никогда не собираются:** ФИО, логины, пароли, cookies, токены, скрипты, стили, тексты вопросов и введённые вами ответы в структурной телеметрии.
  - Email, телефоны, длинные числовые ID, хэши и секретоподобные строки автоматически маскируются; при желании сбор снимков и метрик отключается серверными флагами.
- **Moodle V2 first-party сбор** — при подключённом аккаунте и включённом тумблере **Пополнять базу MooDuSh** *(по умолчанию включён — в том числе для страниц `review.php` в режиме «Только SyncShare»)* расширение отправляет со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` нормализованное содержимое вопроса, выбранные варианты и признаки оценки, чтобы общая база могла проверять верные ответы (без перехвата сторонних API). Запросы авторизуются вашим Bearer-токеном; на сервере сохраняется стабильный псевдонимный HMAC-хэш от идентификатора пользователя, а ФИО, логины, пароли и cookies никогда не собираются. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.
- **📷 Кнопка скриншота вопроса (opt-in)** — выключена по умолчанию и даже не добавляется в DOM, пока вы не включите её в настройках платформы. Запускается только по вашему клику, обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и кладёт изображение **только в локальный буфер обмена** — на сервер скриншоты не отправляются.

## Частые вопросы и ограничения

### Известные ограничения OpenEdu

Некоторые интерактивные XBlock-задания OpenEdu устроены как внешние приложения или требуют творческого ответа, поэтому не заполняются автоматически:
- `openassessment` (эссе, развёрнутые ответы, взаимооценка),
- `jsinput` (кастомные интерактивные iframe-задания),
- `lti` / `lti_consumer` (внешние тренажёры и стенды),
- `drag-and-drop-v2` и `peerinstruction`.

Когда расширение встречает такой блок, оно сохраняет ссылку на страницу в разделе **Настройки → Задания для ручного решения**, чтобы вы ничего не пропустили.

### FAQ

<details>
<summary><b>Расширение не показывает ответы на OpenEdu или Moodle V2</b></summary>

1. Убедитесь, что вы зарегистрированы в [@paramext_bot](https://t.me/paramext_bot) и выполнили вход в MooDuSh (статус **Аккаунт подключён** в разделе **Настройки**).
2. Откройте **Настройки → Свой сервер и диагностика** и нажмите **Проверить** рядом с адресом сервера.
3. Проверьте на главном экране popup, что нужная платформа (**OpenEdu** или **Moodle**) включена своим тумблером.
</details>

<details>
<summary><b>Кнопки палочки не появляются на странице теста</b></summary>

- Убедитесь, что вы находитесь именно на странице с вопросами теста (`attempt.php` в Moodle или учебный модуль с тестом в OpenEdu), а не на странице описания курса.
- Проверьте, что палочка не скрыта стелс-клавишей (`Alt+S` в OpenEdu и Moodle). Если она скрыта, в главном окне popup также появится полоска **«Палочка скрыта · Показать»**.
- Попробуйте обновить страницу (`F5`) и убедитесь, что расширение включено в `chrome://extensions`.
</details>

<details>
<summary><b>Как переключить режим «Всплывающее у вопроса» / «Боковая панель» и включить 📷 скриншот?</b></summary>

Откройте popup MooDuSh и нажмите на нужную платформу (**OpenEdu** или **Moodle**, либо иконку `⚙` справа):
- В блоке **Окно ответов** выберите **Всплывающее** (только иконка `✨` и выпадающее меню у вопроса) или **Боковая панель** (закреплённая панель со списком, поиском и «Применить пустые»).
- Чтобы добавить кнопку 📷 для копирования скриншота вопроса в буфер обмена (для быстрой вставки в нейросеть), включите тумблер **Кнопка скриншота вопроса** — он настраивается независимо для OpenEdu и Moodle.
</details>

<details>
<summary><b>Как работает гибридный режим Moodle V2 («Авто (MooDuSh + SyncShare)»)?</b></summary>

В режиме **Авто (MooDuSh + SyncShare)** (выбран по умолчанию) расширение выбирает **одного провайдера на всю страницу попытки**: страницы, содержащие классические legacy-типы (`multichoice`, `shortanswer`, `match` и др.), обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, если все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (`ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`). Для большинства типов Moodle V2 доступна ручная вставка ответа из виджета, а для `ordering` и `ddwtos` ответ выводится с пометкой **«Введите вручную»**. Параллельно, пока подключён аккаунт и включён тумблер **Пополнять базу MooDuSh**, со страниц `attempt.php` и `review.php` в базу MooDuSh отправляются нормализованные вопросы, выбранные варианты и признаки оценки. Чтобы всегда использовать единый виджет `MoodushStickUI` и 📷 скриншот на Moodle, выберите **Только MooDuSh**; чтобы оставить только классический SyncShare без отправки данных в MooDuSh, выберите **Только SyncShare** и выключите тумблер **Пополнять базу MooDuSh**.
</details>

<details>
<summary><b>Задание не заполнилось, показана ошибка 422 или лимит 429</b></summary>

- **Ответ не применился:** наличие ответа в базе не гарантирует совместимость со всеми нестандартными виджетами — проверьте выбранные варианты и при необходимости заполните вручную.
- **Ошибка 422 (валидация):** возникает, например, у очень больших таблиц соответствий, превышающих лимит вариантов ответа на один вопрос; остальные вопросы на странице продолжают работать.
- **Ошибка 429 (rate limit):** сработала защита от слишком частых запросов — подождите указанное в панели время, кэшированные ответы при этом останутся доступны.
</details>

<details>
<summary><b>Авто-прохождение в Moodle не переходит на следующую страницу</b></summary>

Откройте **Moodle (`⚙`)** в popup, выберите режим вставки **Авто-прохождение** и проверьте поле **Текст кнопки «Далее»** — оно должно совпадать с подписью кнопки на сайте вашего вуза (по умолчанию `Следующая страница`).
</details>

<details>
<summary><b>Как подключить свой бэкенд или открыть диагностику?</b></summary>

Все технические параметры вынесены в раздел **Настройки → Свой сервер и диагностика**:
- переключение версии OpenEdu API (`V2` / legacy `V1`),
- указание собственного HTTPS-адреса сервера (или `http://localhost` для разработки) с проверкой доступности и безопасной сменой origin без переноса старого токена,
- подсветка найденных вопросов на странице (**Подсветить найденные вопросы**),
- версия MooDuSh, версия правил, проверка обновлений, канал сборки и кнопка **Сбросить кэш правил**.

Общие параметры ответов (**Показывать популярные ответы**, **Когда обновлять раздел**) и **Напоминания OpenEdu** находятся на экране **Настройки**.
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

Workflow [`.github/workflows/extension.yml`](.github/workflows/extension.yml) запускает JS- и Python-тесты, собирает `dist/moodush-extension.zip` (папка `docs/` в ZIP не попадает) и генерирует `dist/release-manifest.json`. При push в ветки `main`/`master` публикация GitHub Release пропускается, если релиз для текущей версии уже существует; push тега `v*` публикует или обновляет релиз, а при ручном запуске `workflow_dispatch` публикацию релиза можно включать или отключать параметром `release`.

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

## Ссылки и обратная связь

- **Telegram-канал с новостями и релизами:** [@moodush_news](https://t.me/moodush_news)
- **Telegram-бот для получения токена и статистики:** [@paramext_bot](https://t.me/paramext_bot)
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
