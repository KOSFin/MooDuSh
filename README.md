<div align="center">

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg"><img src="docs/assets/hero-light.svg" alt="MooDuSh — умная палочка, проверенные ответы и автозаполнение онлайн-тестов" width="840" height="96"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-download-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-download-light.svg"><img src="docs/assets/btn-download-light.svg" alt="Скачать MooDuSh ZIP" width="232" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/paramext_bot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-bot-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-bot-light.svg"><img src="docs/assets/btn-bot-light.svg" alt="Токен · @paramext_bot" width="206" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/moodush_news"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-news-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-news-light.svg"><img src="docs/assets/btn-news-light.svg" alt="Канал · @moodush_news" width="212" height="40"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><img src="https://img.shields.io/github/v/release/KOSFin/MooDuSh?style=flat-square&label=Release&color=0f766e" alt="GitHub Release"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/releases"><img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/total?style=flat-square&label=Downloads&color=15803d" alt="Total Downloads"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/actions/workflows/extension.yml"><img src="https://img.shields.io/github/actions/workflow/status/KOSFin/MooDuSh/extension.yml?branch=main&label=CI&style=flat-square" alt="Extension CI"></a></p>

  <p align="center"><a href="#платформы-типы-заданий-и-вузы"><picture><source media="(prefers-color-scheme: dark)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=dark"><source media="(prefers-color-scheme: light)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light"><img src="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light" alt="Статистика базы MooDuSh: проверенные ответы, вопросы, курсы и покрытие" width="840"></picture></a></p>

</div>

---

<p align="center">
  <sub>
    <a href="#платформы-типы-заданий-и-вузы">Платформы</a> ·
    <a href="#установка-за-минуту">Установка</a> ·
    <a href="#возможности">Возможности</a> ·
    <a href="#интерфейс">Интерфейс</a> ·
    <a href="#что-нового-в-v350">Что нового</a> ·
    <a href="#режимы-и-клавиши">Режимы</a> ·
    <a href="#правила-и-приватность">Приватность</a> ·
    <a href="#частые-вопросы">FAQ</a> ·
    <a href="#для-разработчиков-и-self-host">Разработчикам</a>
  </sub>
</p>

## Платформы, типы заданий и вузы

<table>
  <thead>
    <tr>
      <th align="left">Платформа</th>
      <th align="left">Сайты</th>
      <th align="left">Поддерживаемые форматы и режимы</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-openedu-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-openedu-light.svg"><img src="docs/assets/logo-openedu-light.svg" alt="OpenEdu" width="22" height="22" align="absmiddle"></picture>&nbsp;&nbsp;<b>OpenEdu</b></td>
      <td nowrap><code>openedu.ru</code><br><sub>и <code>apps.openedu.ru</code></sub></td>
      <td><b>8+ форматов:</b> выбор 1/N, текст и числа, выпадающие списки, составные пропуски <code>[1]..[N]</code>, сопоставление, drag-таблицы и <code>rsv1</code>-тренажёры. Режимы «Палочка», «Авто-вставка» и «Авто-прохождение».</td>
    </tr>
    <tr>
      <td nowrap><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-moodle-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-moodle-light.svg"><img src="docs/assets/logo-moodle-light.svg" alt="Moodle" width="22" height="22" align="absmiddle"></picture>&nbsp;&nbsp;<b>Moodle</b></td>
      <td nowrap>Порталы 3.x–5.x<br><sub>MooDuSh V2 + SyncShare</sub></td>
      <td><b>16 типов заданий:</b> <code>multichoice</code>, <code>truefalse</code>, <code>shortanswer</code>, <code>numerical</code>, <code>match</code>, <code>gapselect</code>, <code>multianswer</code> (Cloze), <code>ddwtos</code>, <code>ordering</code>, <code>calculated</code> / <code>calculatedsimple</code> / <code>calculatedmulti</code>, <code>ddmatch</code>, <code>wordselect</code>, <code>ddimageortext</code>, <code>stack</code>. Автосбор ответов в базу MooDuSh (включая типы вне SyncShare).</td>
    </tr>
    <tr>
      <td nowrap><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-stepik-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-stepik-light.svg"><img src="docs/assets/logo-stepik-light.svg" alt="Stepik" width="22" height="22" align="absmiddle"></picture>&nbsp;&nbsp;<b>Stepik</b></td>
      <td nowrap><code>stepik.org</code><br><sub>новинка v3.5.0 · opt-in</sub></td>
      <td><b>7 основных типов:</b> <code>choice</code> (1/N), <code>string</code>, <code>number</code>, <code>matching</code>, <code>sorting</code>, <code>table</code> (radio/checkbox), <code>fill-blanks</code> (input/select). Единая палочка (поповер / панель), локальный 📷 скриншот и пассивный сбор только полных верных решений (<code>score = 1</code>).</td>
    </tr>
  </tbody>
</table>

**Уже используют студенты 20+ вузов** на OpenEdu и Moodle: **УрФУ**, **СПбПУ**, **НИУ ВШЭ**, **КФУ**, **ТПУ**, **НИТУ МИСиС**, **СПбГУ**, **РУДН**, **Московский Политех**, **РТУ МИРЭА**, **ГУАП**, **КНИТУ**, **ВолгГМУ**, **ПетрГУ**, **УдГУ**, **ТГАСУ**, **МГУТУ**, **МГТУ им. Носова**, **МУИВ**, **СПбУТУиЭ**, **SDU** — а также любой другой портал на Moodle (расширение определяет структуру страниц автоматически, без ручных списков доменов).

<details>
<summary><b>Полная матрица типов заданий (OpenEdu · Moodle · Stepik)</b></summary>

| Платформа | Вставка в 1 клик + «Отменить» (Undo) | Без Undo / «Введите вручную» / ручное решение |
|-----------|--------------------------------------|-----------------------------------------------|
| **OpenEdu** | Одиночный и множественный выбор (`radio` / `checkbox`), текст и числа, выпадающие списки, составные пропуски `[1]..[N]`, медиа-варианты, обычные таблицы соответствий (`MatchingTable`), `rsv1`-тренажёры | **Вставка в 1 клик (без Undo):** `drag-table`, `drag-order`, `DragMatchingTable`. **Ручное решение:** интерактивные и творческие XBlock (`openassessment`, `jsinput`, `lti`/`lti_consumer`, `drag-and-drop-v2`, `peerinstruction`) не подставляются автоматически и сохраняются в **Настройки → Задания для ручного решения** |
| **Moodle (16 типов V2)** | `multichoice`, `truefalse`, `shortanswer`, `numerical`, `match`, `gapselect`, `multianswer` (Cloze), `calculated`, `calculatedsimple`, `calculatedmulti`, `wordselect`, `stack` (одиночные и составные поля) | `ddwtos`, `ordering`, `ddmatch`, `ddimageortext` — проверенный ответ выводится в палочке с пометкой **«Введите вручную»**, не ломая drag/canvas-вёрстку сайта |
| **Stepik (7 типов, opt-in)** | `choice` (1/N), `string` (короткие ответы), `number`, `matching` (через штатные стрелки порядка), `sorting`, `table` (radio/checkbox), `fill-blanks` (input и стандартные select) | Необратимые кастомные select-виджеты в `fill-blanks` выводятся с подсказкой **«Введите вручную»**. Задания с кодом (`code`), эссе (`free-answer`), `dataset`, `random-tasks`, `math`, экзамены, peer-review и файлы намеренно исключены и не собираются |

</details>

## Установка за минуту

1. Скачайте **[`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip)** и распакуйте в постоянную папку (не удаляйте её после установки).
2. Откройте `chrome://extensions` → включите **Режим разработчика** → нажмите **Загрузить распакованное расширение** и выберите папку с `manifest.json`.
3. Получите личный токен в **[@paramext_bot](https://t.me/paramext_bot)** (`/start`), вставьте в окно MooDuSh и нажмите **Войти в MooDuSh**. Для работы на **Stepik** включите тумблер **Stepik** в popup (по умолчанию выключен).

<details>
<summary><b>Другие браузеры (Яндекс, Edge, Brave, Opera, Vivaldi), замена SyncShare и обновление</b></summary>

**Страница расширений в Chromium-браузерах:**
- Google Chrome / Brave / Vivaldi: `chrome://extensions`
- Яндекс.Браузер: `browser://extensions`
- Microsoft Edge: `edge://extensions`
- Opera: `opera://extensions`

Закрепите иконку MooDuSh на панели браузера. При первом открытии popup расширение попросит принять политику обработки данных на отдельной странице, после чего откроется единый вход **«Войти в MooDuSh»** сразу для **OpenEdu**, **Moodle V2** и **Stepik** (личный Bearer-токен никому не передавайте; сменить или отвязать аккаунт можно в **Настройки → Изменить / Отвязать** без потери настроек платформ). Если в Moodle нужен исключительно классический SyncShare без отправки результатов в базу MooDuSh, откройте **Moodle (`⚙`)**, выберите источник **Только SyncShare** и выключите **Пополнять базу MooDuSh**.

**Замена SyncShare:** если ранее был установлен [оригинальный SyncShare](https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar) из Chrome Web Store, MooDuSh заменит его автоматически (оба расширения используют один ключ Chrome). Весь функционал Moodle сохранится.

**Обновление:** при выходе новой версии в popup и панели появляется тихая 1-строчная плашка **Скачать** (скрывается крестиком `×` до следующего релиза).
- **Из ZIP:** скачайте свежий [`moodush-extension.zip`](https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip) из [Releases](https://github.com/KOSFin/MooDuSh/releases/latest) и замените файлы в вашей папке расширения (если запускаете свой бэкенд, сохраните `.env`).
- **Из Git / папки со скриптами:** запустите из папки расширения:
  - Linux / macOS: `./scripts/update.sh`
  - Windows (PowerShell): `.\scripts\update.ps1`
- После замены файлов откройте `chrome://extensions`, нажмите **↻** у MooDuSh и перезагрузите вкладку с тестом (само расширение не перезаписывает файлы на диске из браузера).

</details>

## Возможности

- **OpenEdu** — проверенные ответы, похожие формулировки, поддержка таблиц, drag-and-drop и `rsv1`-тренажёров, гибкая автоматизация и напоминания о ручных заданиях.
- **Гибридный Moodle V2** — все 16 типов заданий, режимы `Авто / Только MooDuSh / Только SyncShare`, единая палочка и пополнение собственной базы.
- **Stepik (opt-in)** — 7 основных типов заданий, пассивная работа без лишних запросов к `stepik.org`, единый виджет палочки и безопасный сбор только полных верных решений (`score = 1`).
- **Виджет палочки, группировка и 📷 скриншот** — поповер у вопроса или боковая панель, `[1]..[4]` в одной карточке, локальный снимок вопроса в буфер и стелс-скрытие `Alt+S`.

<details>
<summary><b>Подробнее про OpenEdu</b></summary>

- **Проверенные ответы и резервная статистика** — проверенные решения помечаются зелёным счётчиком подтверждений (`👤 N`) отдельно от популярных выборов других студентов («Не проверено») и неинтерактивных неверных вариантов (зачёркнутый текст, `×N`); похожие формулировки вопросов подсвечиваются с процентом совпадения.
- **Широкая поддержка типов заданий** — одиночный и множественный выбор (`radio` / `checkbox`), текстовые и числовые поля, выпадающие списки, медиа-варианты, таблицы соответствий (`MatchingTable`), предзагрузочные таблицы, задания на сортировку и перетаскивание (`drag-table`, `drag-order`) и `rsv1`-тренажёры.
- **Гибкая автоматизация** — режимы **Палочка**, **Авто-вставка** и **Авто-прохождение** с выбором точности ответов, опциональным автонажатием «Проверить», переходом к следующему разделу (в том числе только после выполнения текущего) и настраиваемой паузой перехода (по умолчанию `1.8 сек` / `1800 мс`). По умолчанию неподтверждённые и похожие ответы не подставляются автоматически.
- **Напоминания о ручных заданиях** — неподдерживаемые блоки (эссе, внешние интерактивные модули) автоматически сохраняются в **Настройки → Задания для ручного решения**.
- **Устойчивость к сбоям** — локальный кэш ответов, корректная обработка ошибок валидации (`422`) на уровне отдельного вопроса без поломки всей страницы, бережная обработка лимитов сервера (`429`) с обратным отсчётом и ненавязчивая 1-строчная плашка о выходе новой версии.

</details>

<details>
<summary><b>Подробнее про гибридный Moodle V2 (16 типов заданий)</b></summary>

- **Авто (MooDuSh + SyncShare)** *(по умолчанию)* — расширение выбирает **одного провайдера на всю страницу попытки**: страницы с классическими legacy-типами (`multichoice`, `shortanswer`, `match` и др.) обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, когда все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (например, `ddwtos`, `ordering`, `calculated`, `calculatedsimple`, `calculatedmulti`, `ddmatch`, `wordselect`, `ddimageortext`, `stack`, `oumultiresponse`, `randomsamatch`).
- **Только MooDuSh** — единый виджет `MoodushStickUI` и 📷 скриншот на всех 16 поддерживаемых типах Moodle V2: показывается проверенный бесконфликтный ответ; для 12 типов доступна ручная вставка в 1 клик с `Отменить`, а для сложных drag/canvas-форматов (`ddwtos`, `ordering`, `ddmatch`, `ddimageortext`) ответ показывается с пометкой **«Введите вручную»**.
- **Только SyncShare** — классический интерфейс SyncShare (`syncshare.naloaty.me/api`), включая legacy-режимы **Авто-вставка** (`Alt+A`) и **Авто-прохождение** с настраиваемой подписью кнопки «Далее» (`Следующая страница` по умолчанию).
- **Пополнять базу MooDuSh** *(включён по умолчанию)* — пока подключён аккаунт и тумблер включён, со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` отправляются нормализованный вопрос, выбранные варианты и признаки оценки. В режиме **Только SyncShare** с включённым пополнением попытка на `attempt.php` сохраняется только как локальный черновик, а в MooDuSh отправляется только `review.php`. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.

</details>

<details>
<summary><b>Подробнее про Stepik (opt-in)</b></summary>

- **Выключен по умолчанию (opt-in)** — до явного включения тумблера **Stepik** на главном экране popup расширение полностью неактивно на `stepik.org`.
- **Ноль лишних запросов к Stepik** — адаптер пассивно читает штатные ответы API самого урока (`lessons`, `steps`, `attempts`, `submissions`) и не делает собственных запросов к серверам Stepik, не читает cookies и токены.
- **7 типов заданий и безопасная вставка** — `choice` (1/N), `string`, `number`, `matching`, `sorting`, `table` (radio/checkbox) и `fill-blanks` (input/select). Вставка запускается только по вашему клику, не нажимает «Отправить», проверяет фактическое состояние полей и поддерживает `Отменить` (не перезаписывая ваши ручные правки).
- **Поиск ответов и отдельный тумблер пополнения базы** — при включённой платформе Stepik, активном техническом согласии и подключённом аккаунте поиск отправляет в MooDuSh нормализованный текст вопроса, варианты и контекст (даже если пополнение базы выключено); отказ от технического сбора полностью отключает поиск. Отдельный тумблер **Пополнять базу MooDuSh** в **← Stepik** выключен по умолчанию: при включении он отправляет только полные верные решения (`status = correct` и числовой `score = 1`) и события применения ответа (результат, причину и длительность). Код, эссе, вложения и скриншоты никогда не отправляются.

</details>

<details>
<summary><b>Подробнее про интерфейс палочки и 📷 скриншот</b></summary>

- **Единый виджет Shadow DOM v2 (`MoodushStickUI`)** — изолированный от стилей LMS интерфейс в двух режимах: **Всплывающее** (чистый поповер рядом с вопросом без боковой панели) и **Боковая панель** (изменение размера, поиск, фильтры, массовое применение «Применить пустые» / «Заменить всё» на OpenEdu — на Moodle V2 и Stepik ответы применяются по одному вопросу, реальная отмена `Отменить`, двусторонний скролл, включая кросс-доменные `apps.openedu.ru` iframe, и автоматическая поддержка светлой/тёмной темы).
- **Умная группировка составных пропусков `[1]..[4]`** — под-вопросы одного предложения сворачиваются в одну карточку с пронумерованными слотами, общей кнопкой `Все верные (N)` и одной иконкой `✨ N` у начала блока без изменения ключей БД V2.
- **📷 Скриншот вопроса в буфер обмена (opt-in)** — включается независимо для OpenEdu, Moodle и Stepik в настройках платформы; перед кадром скрывает все элементы расширения (`0 px` сдвига), обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и копирует его прямо в локальный буфер обмена для вставки в нейросеть.
- **Стелс-скрытие и клавиатура** — мгновенное скрытие/возврат палочки по `Alt+S`, сворачивание панели / закрытие поповера по `Esc`, быстрая навигация `↑` / `↓` / `Enter` и `1–9`.

</details>

## Интерфейс

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-main-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-main-light.png">
        <img src="docs/screenshots/popup-main-light.png" alt="Главный экран popup MooDuSh: OpenEdu, Moodle и Stepik" width="255">
      </picture><br>
      <sub><b>Главный экран</b> · 3 платформы, 0 скролла</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-openedu-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-openedu-light.png">
        <img src="docs/screenshots/popup-openedu-light.png" alt="Настройки OpenEdu в popup MooDuSh" width="255">
      </picture><br>
      <sub><b>← OpenEdu</b> · окно, хоткей и 📷 скриншот</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-stepik-dark.png">
        <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/popup-stepik-light.png">
        <img src="docs/screenshots/popup-stepik-light.png" alt="Настройки Stepik в popup MooDuSh" width="255">
      </picture><br>
      <sub><b>← Stepik</b> · opt-in, окно и 📷 скриншот</sub>
    </td>
  </tr>
</table>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-ui-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-ui-light.png">
    <img src="docs/screenshots/stick-ui-light.png" alt="Боковая панель MooDuSh с группировкой пропусков на OpenEdu" width="820">
  </picture><br>
  <sub><b>OpenEdu · боковая панель:</b> проверенные ответы, группировка пропусков <code>[1]..[4]</code> с кнопкой <code>✨ 4</code>, поиск, «Применить пустые» и 📷 скриншот</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stepik-stick-popover-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stepik-stick-popover-light.png">
    <img src="docs/screenshots/stepik-stick-popover-light.png" alt="Виджет MooDuSh StickUI на Stepik в режиме Всплывающее у вопроса" width="820">
  </picture><br>
  <sub><b>Stepik · «Всплывающее у вопроса»:</b> единый виджет <code>MoodushStickUI</code>, проверенный ответ <code>👤 7</code> со вставкой в 1 клик и кнопка 📷 скриншота</sub>
</p>

<details>
<summary><b>Ещё скриншоты: Stepik (боковая панель), OpenEdu (поповер), гибридный Moodle V2 и все экраны Popup в обеих темах</b></summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stepik-stick-sidebar-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stepik-stick-sidebar-light.png">
    <img src="docs/screenshots/stepik-stick-sidebar-light.png" alt="Виджет MooDuSh StickUI на Stepik в режиме Боковая панель" width="820">
  </picture><br>
  <sub><b>Stepik · боковая панель:</b> закреплённый список ответов, быстрая вставка, 📷 скриншот и стелс-скрытие <code>Alt+S</code></sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stick-popover-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/stick-popover-light.png">
    <img src="docs/screenshots/stick-popover-light.png" alt="Режим Всплывающее у вопроса MooDuSh на OpenEdu" width="820">
  </picture><br>
  <sub><b>OpenEdu · «Всплывающее у вопроса» (<code>popover</code>):</b> поповер рядом с вопросом без боковой панели, счётчик <code>👤 29</code>, неинтерактивный неверный ответ и кнопка 📷 скриншота</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/moodle-v2-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/moodle-v2-light.png">
    <img src="docs/screenshots/moodle-v2-light.png" alt="Единый виджет MooDuSh StickUI в режиме Moodle V2 Только MooDuSh" width="820">
  </picture><br>
  <sub><b>Гибридный Moodle V2 («Только MooDuSh»):</b> единый виджет <code>MoodushStickUI</code>, проверенный бесконфликтный ответ <code>👤 22</code> с ручной вставкой, кнопка 📷 скриншота и вопрос без ответа в базе</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-light.png" alt="Главный экран Popup — светлая тема" width="268"><br>
      <sub><b>Главный экран (3 платформы)</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-main-dark.png" alt="Главный экран Popup — тёмная тема" width="268"><br>
      <sub><b>Главный экран (3 платформы)</b> · тёмная тема</sub>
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
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-stepik-light.png" alt="Настройки Stepik — светлая тема" width="268"><br>
      <sub><b>← Stepik</b> · светлая тема</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-stepik-dark.png" alt="Настройки Stepik — тёмная тема" width="268"><br>
      <sub><b>← Stepik</b> · тёмная тема</sub>
    </td>
  </tr>
</table>

</details>

## Что нового в v3.5.0

<details>
<summary><b>Посмотреть все изменения v3.5.0</b> — поддержка Stepik (opt-in), все 16 типов Moodle V2, фиксы v3.4.1 и общая статистика 3 платформ</summary>

- **Новая 3-я платформа — Stepik (`stepik.org`, opt-in)** — поддержка 7 основных типов заданий (`choice`, `string`, `number`, `matching`, `sorting`, `table`, `fill-blanks`), единый виджет `MoodushStickUI` (поповер и боковая панель), кнопка локального 📷 скриншота и пассивное наблюдение без дополнительных сетевых запросов к Stepik. Платформа включается тумблером на главном экране Popup (по умолчанию выключена), а пополнение базы (`status = correct` и числовой `score = 1`) и кнопка 📷 скриншота управляются независимо внутри экрана **← Stepik**; код, эссе, вложения и скриншоты никогда не отправляются.
- **Все 16 типов заданий Moodle V2** — к базовому набору добавлены `ddmatch`, `wordselect`, `ddimageortext`, `stack` и расчётные типы `calculated` / `calculatedsimple` / `calculatedmulti`. Для 12 форматов работает вставка в 1 клик с `Отменить`, а для drag/canvas-заданий (`ddwtos`, `ordering`, `ddmatch`, `ddimageortext`) ответ выводится с честной пометкой **«Введите вручную»** без поломки вёрстки портала.
- **Стабильность парсеров и исправления v3.4.1** — исправлена обработка пользовательских маркеров `data-userid` на порталах вузов (КФУ, ВолгГМУ и др.), улучшена работа с предзагрузочными таблицами и `rsv1`-тренажёрами на OpenEdu, усилена сериализация MathML / `aria-label` и фильтрация клиентской телеметрии от чужих ошибок страницы.
- **Публичные метрики для всех 3 платформ** — счётчики ответов, вопросов, курсов и тестов в `/api/v2/public/*` теперь объединяют `openedu`, `moodle` и `stepik` с разделением ключей курсов и тестов по платформе (без коллизий и без счётчиков пользователей); показатель `coveragePercent` (бейдж `coverage` и 4-й столбец карточки) по-прежнему отражает покрытие за 7 календарных дней по OpenEdu.

</details>

<details>
<summary><b>История изменений v3.4.0</b> — чистый Popup без дублей, 2 режима палочки, группировка [1]..[4], 📷 скриншот, Moodle V2 и обновлённый бот</summary>

- **Единый чистый Popup без дублей** — список платформ с независимыми тумблерами и кнопкой `⚙`; настройки каждой платформы вынесены на свой отдельный экран, главный экран помещается без скролла. Единый вход **«Войти в MooDuSh»** через `@paramext_bot`; «Свой сервер и диагностика» аккуратно скрыт внутри Настроек.
- **Два режима окна палочки** — переключение между **«Всплывающее»** (чистый поповер рядом с вопросом без боковой панели) и **«Боковая панель»** (изменение размера, поиск, фильтры, двусторонний скролл, включая `apps.openedu.ru` iframe, и массовое применение «Применить пустые» / «Заменить всё»).
- **Группировка пропусков `[1]..[4]` и 📷 скриншот** — составной вопрос с несколькими пропусками отображается одной компактной карточкой и одной кнопкой `✨ 4` на странице (ключи БД не меняются). Опциональная кнопка **📷 скриншота вопроса** скрывает UI без сдвига страницы и копирует чистый PNG вопроса в буфер обмена для вставки в нейросеть.
- **Гибридный Moodle V2 + обновлённый бот** — три режима источника на странице `← Moodle` (`Авто`, `Только MooDuSh`, `Только SyncShare`), пополнение базы `/api/v3/lms/*` и 4 быстрые кнопки в `/start` у `@paramext_bot`.

</details>

## Режимы и клавиши

Настройки режимов и горячих клавиш вынесены на отдельные экраны платформ (`← OpenEdu`, `← Moodle`, `← Stepik`), а аккаунт подключается через **[@paramext_bot](https://t.me/paramext_bot)**.

<details>
<summary><b>Режимы работы OpenEdu, Moodle и Stepik</b></summary>

### Режимы OpenEdu (`← OpenEdu`)

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Показывает inline-кнопки `✨ N` у вопросов и выбранное окно ответов: **Боковая панель** *(по умолчанию — список, поиск, фильтры, изменение размера, массовое применение «Применить пустые» / «Заменить всё»)* или **Всплывающее** *(компактный поповер у вопроса без боковой панели)*. |
| **Авто-вставка** | Автоматически заполняет найденные проверенные ответы. Настраиваются **Точность ответов** (*Только проверенные здесь* / *Проверенные + похожие* / *Разрешить популярные без проверки*; по умолчанию неподтверждённые и похожие не подставляются автоматически), **Нажимать «Проверить»** и действие **Если ответа нет** (*Остановиться* / *Показать вопрос* / *Перейти дальше*). |
| **Авто-прохождение** | Полностью автоматическое заполнение и отправка ответов с настраиваемым **Переходом к разделу** (*Не переходить* / *После выполнения* / *Всегда*) и **Паузой перехода** (по умолчанию `1.8 сек` / `1800 мс`). |

### Режимы Moodle (`← Moodle`)

| Параметр / Режим | Как работает |
|------------------|--------------|
| **Источник ответов** | **Авто (MooDuSh + SyncShare)** *(по умолчанию: выбирает **одного провайдера на всю страницу попытки** — страницы с классическими legacy-типами `multichoice`, `shortanswer`, `match` и др. обслуживает legacy SyncShare, а страницы, где все вопросы кроме эссе/описаний относятся к типам Moodle V2 вне legacy-набора — например, `ddwtos`, `ordering`, `calculated`, `calculatedsimple`, `calculatedmulti`, `ddmatch`, `wordselect`, `ddimageortext`, `stack`, `oumultiresponse`, `randomsamatch`, — ведёт `MoodushStickUI`)*, **Только MooDuSh** *(единый виджет `MoodushStickUI` и 📷 скриншот на всех 16 поддерживаемых типах)* или **Только SyncShare** *(классический интерфейс SyncShare)*. |
| **Окно ответов MooDuSh** | **Всплывающее** *(по умолчанию — только иконка и выпадающее меню у вопроса)* или **Боковая панель** *(используется, когда страницу попытки обслуживает `MoodushStickUI`)*. |
| **Пополнять базу MooDuSh** | Включён по умолчанию *(пока подключён аккаунт; в режиме «Только SyncShare» попытка на `attempt.php` сохраняется только как локальный черновик, а в MooDuSh отправляется только `review.php`)*. Выключите тумблер, чтобы полностью прекратить отправку попыток/результатов Moodle в базу MooDuSh. |
| **Палочка** *(по умолчанию)* | В адаптере Moodle V2 показывает проверенный бесконфликтный ответ с ручной вставкой (для `ddwtos`, `ordering`, `ddmatch` и `ddimageortext` — подсказка **«Введите вручную»**); в legacy SyncShare открывает статистику SyncShare. |
| **Авто-вставка** *(legacy SyncShare)* | Заполняет ответы по статистике SyncShare сразу при открытии страницы теста (**Вставлять ответы при открытии**) или вручную по клавише `Alt+A`. |
| **Авто-прохождение** *(legacy SyncShare)* | Решает тест автоматически через `syncshare.naloaty.me/api` и переходит по кнопке «Далее» (текст кнопки настраивается, по умолчанию `Следующая страница`; запуск/остановка кнопками **Старт** / **Стоп** на текущей вкладке). |

### Настройки Stepik (`← Stepik`, opt-in)

| Параметр | Как работает |
|----------|--------------|
| **Тумблер Stepik** *(на главном экране)* | **Выключен по умолчанию.** Пока он выключен, расширение не наблюдает за `stepik.org` и не отправляет запросов. При включении, активном техническом согласии и подключённом аккаунте поиск ответов отправляет в MooDuSh нормализованный вопрос, варианты и контекст (даже если пополнение базы выключено); отказ от технического сбора полностью отключает поиск. |
| **Окно ответов MooDuSh** | **Всплывающее** *(по умолчанию — иконка `✨` и поповер рядом с вопросом)* или **Боковая панель** *(закреплённая панель справа)*. |
| **Пополнять базу MooDuSh** | **Выключен по умолчанию.** При включении отправляет только полные верные решения поддерживаемых тестовых шагов (`status = correct` и числовой `score = 1`) и события применения ответа (результат, причину и длительность); код, эссе, вложения и скриншоты никогда не отправляются. |
| **Кнопка скриншота вопроса** | **Выключена по умолчанию.** Копирует обрезанный PNG шага в локальный буфер обмена без загрузки на сервер. |

> Собственные адаптеры **Moodle V2** и **Stepik** поддерживают хоткей показа/скрытия (`Alt+S`) и ручную вставку проверенных ответов по клику с отменой `Отменить` (без автонажатия «Отправить»); режимы **Авто-вставка** (`Alt+A`) и **Авто-прохождение** на Moodle относятся к пути legacy SyncShare.

</details>

<details>
<summary><b>Горячие клавиши по умолчанию</b></summary>

Сочетания можно переназначить на странице настроек платформы (кликните по полю клавиши и нажмите нужное сочетание; клавиша `Escape` зарезервирована и не может быть назначена для сочетаний показа/скрытия палочки).

| Платформа | Действие | Клавиша по умолчанию |
|-----------|----------|----------------------|
| **OpenEdu** | Показать / скрыть палочку полностью (стелс-режим) | `Alt+S` (`Alt+KeyS`) |
| **Moodle** | Показать / скрыть палочку полностью *(Moodle V2 и legacy)* | `Alt+S` (`Alt+KeyS`) |
| **Stepik** | Показать / скрыть палочку полностью | `Alt+S` (`Alt+KeyS`) |
| **Moodle (legacy SyncShare)** | Вставить ответы вручную *(в режимах Авто-вставка / Авто-прохождение)* | `Alt+A` (`Alt+KeyA`) |
| **Виджет палочки** | Свернуть боковую панель в 3.5px полоску или закрыть поповер | `Escape` |
| **Виджет палочки** | Навигация по ответам и быстрая вставка с клавиатуры | `↑` / `↓` / `Enter`, `1–9` |

</details>

<details>
<summary><b>Команды Telegram-бота @paramext_bot</b></summary>

| Команда | Назначение |
|---------|------------|
| `/start` | Регистрация, выдача персонального токена и 4 быстрые кнопки: **Скачать расширение**, **Моя статистика**, **Поделиться**, **Канал новостей** |
| `/token` | Показать текущий токен + кнопка **Перегенерировать токен** |
| `/stats` | Личная статистика OpenEdu: курсы, тесты, вопросы, правильные ответы и попытки |
| `/help` | Краткая справка по командам и подключению |

</details>

## Правила и приватность

Парсер OpenEdu обновляется декларативным JSON без скачивания JS, Stepik включается только по вашему явному согласию (без сбора кода и эссе), 📷 скриншоты не покидают ваш компьютер, а личные данные (ФИО, логины, пароли, cookies) никогда не собираются.

<details>
<summary><b>Подробнее о живых правилах OpenEdu, сборе Moodle V2, opt-in на Stepik и приватности 📷 скриншотов</b></summary>

- **Живые декларативные правила (`GET /v2/openedu/rules`)** — начиная с v3.2.0 сервер отдаёт только JSON-конфигурацию (дополнительные CSS-селекторы, регулярные выражения с валидацией, лимиты, флаги и сервисные уведомления). **Никакой серверный JavaScript не скачивается и не исполняется.** Правила кэшируются локально на **6 часов** с поддержкой `ETag` (`304 Not Modified`); при отсутствии сети используются последние сохранённые или встроенные правила. Принудительно сбросить кэш можно в **Настройки → Свой сервер и диагностика → Сбросить кэш правил**.
- **Приватность и структурная телеметрия OpenEdu** — для поиска и сохранения решений расширение общается с настроенным бэкендом, авторизуясь вашим локально сохранённым токеном. При смене адреса сервера в self-host режиме токен **никогда** не переносится на другой origin. Если парсер встречает неизвестный тип задания или ошибку применения, может отправляться только ограниченный **обезличенный скелет DOM** (теги, очищенные классы/ID, типы контролов, размеры таблиц) и счётчики результата применения (*полностью*, *частично*, *не применено*).
  - **Никогда не собираются:** ФИО, логины, пароли, cookies, токены, скрипты, стили, тексты вопросов и введённые вами ответы в структурной телеметрии.
  - Email, телефоны, длинные числовые ID, хэши и секретоподобные строки автоматически маскируются; при желании сбор снимков и метрик отключается серверными флагами.
- **Moodle V2 first-party сбор (`/api/v3/lms/*`)** — при подключённом аккаунте и включённом тумблере **Пополнять базу MooDuSh** *(включён по умолчанию)* расширение отправляет со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` нормализованное содержимое вопроса, выбранные варианты и признаки оценки для проверки верных ответов (без перехвата сторонних API); в режиме **Только SyncShare** с включённым пополнением попытка на `attempt.php` сохраняется только как локальный черновик, а в MooDuSh отправляется только `review.php`. Запросы авторизуются вашим Bearer-токеном; на сервере сохраняется стабильный псевдонимный HMAC-хэш от идентификатора пользователя, а **ФИО, логины, пароли и cookies никогда не собираются**. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.
- **Stepik opt-in согласие и приватность (`/api/v3/lms/*`)** — интеграция со Stepik **выключена по умолчанию** и чётко разделяет поиск и пополнение базы:
  - **Поиск ответов:** при включённой платформе **Stepik** на главном экране popup, активном техническом согласии (принятой политике обработки данных) и подключённом аккаунте поиск отправляет в MooDuSh нормализованный текст вопроса, варианты и контекст — даже если пополнение базы выключено. Отказ от технического сбора полностью отключает поиск.
  - **Пополнение базы (отдельный тумблер «Пополнять базу MooDuSh» в `← Stepik`, выключен по умолчанию):** при включении отправляет только полные верные решения (`status = correct` и числовой `score = 1`) для 7 поддерживаемых типов тестов, а также события применения ответа (результат, причину и длительность).
  - **Никогда не собираются и не отправляются:** исходный код (`code`), эссе (`free-answer`), файлы/вложения, подсказки, ID пользователей Stepik, cookies, токены и скриншоты. Отключение тумблера мгновенно прерывает активные запросы и очищает локальное состояние.
- **📷 Кнопка скриншота вопроса (opt-in)** — выключена по умолчанию и даже не добавляется в DOM, пока вы не включите её в настройках платформы (независимо для OpenEdu, Moodle и Stepik). Запускается только по вашему клику, скрывает элементы расширения (`0 px` сдвига), обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и кладёт изображение **только в локальный буфер обмена** — на сервер скриншоты не отправляются.

</details>

## Частые вопросы

> **Известные ограничения:** на OpenEdu интерактивные и творческие XBlock (`openassessment`, `jsinput`, `lti`/`lti_consumer`, `drag-and-drop-v2`, `peerinstruction`) сохраняются в **Настройки → Задания для ручного решения**; на Stepik задания с кодом (`code`), эссе (`free-answer`), `dataset`, `random-tasks`, `math`, экзамены и peer-review намеренно не обрабатываются.

<details>
<summary><b>Расширение не показывает ответы на OpenEdu, Moodle V2 или Stepik</b></summary>

1. Убедитесь, что вы зарегистрированы в [@paramext_bot](https://t.me/paramext_bot) и выполнили вход в MooDuSh (статус **Аккаунт подключён** в разделе **Настройки**).
2. Откройте **Настройки → Свой сервер и диагностика** и нажмите **Проверить** рядом с адресом сервера.
3. Проверьте на главном экране popup, что нужная платформа (**OpenEdu**, **Moodle** или **Stepik**) включена своим тумблером *(Stepik выключен по умолчанию)*.

</details>

<details>
<summary><b>Кнопки палочки не появляются на странице теста</b></summary>

- Убедитесь, что вы находитесь именно на странице с поддерживаемым вопросом (`attempt.php` в Moodle, учебный модуль с тестом в OpenEdu или тестовый шаг урока `stepik.org/lesson/.../step/...`), а не на странице описания курса или шаге с кодом/эссе.
- Проверьте, что палочка не скрыта стелс-клавишей (`Alt+S`). Если она скрыта, в главном окне popup также появится полоска **«Палочка скрыта · Показать»**.
- Обновите страницу (`F5`) и убедитесь, что расширение включено в `chrome://extensions`.

</details>

<details>
<summary><b>Как переключить «Всплывающее у вопроса» / «Боковая панель» и включить 📷 скриншот?</b></summary>

Откройте popup MooDuSh и нажмите на нужную платформу (**OpenEdu**, **Moodle** или **Stepik**, либо иконку `⚙` справа):
- В блоке **Окно ответов** выберите **Всплывающее** (только иконка `✨` и выпадающее меню у вопроса) или **Боковая панель** (закреплённая панель со списком и поиском; массовая кнопка «Применить пустые» доступна на **OpenEdu**, а на Moodle V2 и Stepik ответы применяются по одному вопросу).
- Чтобы добавить кнопку 📷 для копирования скриншота вопроса в буфер обмена (для вставки в нейросеть), включите тумблер **Кнопка скриншота вопроса** — он настраивается независимо для OpenEdu, Moodle и Stepik.

</details>

<details>
<summary><b>Как работает гибридный режим Moodle V2 («Авто (MooDuSh + SyncShare)»)?</b></summary>

В режиме **Авто (MooDuSh + SyncShare)** *(по умолчанию)* расширение выбирает **одного провайдера на всю страницу попытки**: страницы, содержащие классические legacy-типы (`multichoice`, `shortanswer`, `match` и др.), обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, если все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (например, `ddwtos`, `ordering`, `calculated`, `calculatedsimple`, `calculatedmulti`, `ddmatch`, `wordselect`, `ddimageortext`, `stack`, `oumultiresponse`, `randomsamatch`). Для 12 типов Moodle V2 доступна ручная вставка из виджета с `Отменить`, а для `ddwtos`, `ordering`, `ddmatch` и `ddimageortext` ответ выводится с пометкой **«Введите вручную»**. Параллельно, пока подключён аккаунт и включён тумблер **Пополнять базу MooDuSh**, со страниц `attempt.php` и `review.php` в базу MooDuSh отправляются нормализованные вопросы, выбранные варианты и признаки оценки *(в режиме «Только SyncShare» попытка на `attempt.php` сохраняется только как локальный черновик, а в MooDuSh отправляется только `review.php`)*. Чтобы всегда использовать `MoodushStickUI` и 📷 скриншот, выберите **Только MooDuSh**; чтобы оставить только классический SyncShare без отправки данных в MooDuSh, выберите **Только SyncShare** и выключите **Пополнять базу MooDuSh**.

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

Все технические параметры вынесены в **Настройки → Свой сервер и диагностика**:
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

<details>
<summary><b>Локальная сборка и тесты (Node.js 20+ / Python 3.12+)</b></summary>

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

</details>

<details>
<summary><b>Self-host через Docker Compose, админ-панель и публичные метрики</b></summary>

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

**Админ-панель** (`/admin`, вход через `/admin/login` с паролем `ADMIN_TOKEN`, cookie-сессией и CSRF-защитой):
- `/admin` — общий обзор и ключевые показатели,
- `/admin/metrics` — метрики применения ответов и работы API,
- `/admin/rules` — редактор живых декларативных правил OpenEdu (`/v2/openedu/rules`),
- `/admin/unknown-tasks` — очередь обезличенных снимков неизвестных заданий (экспорт JSON: `/admin/unknown-tasks.json`),
- `/admin/v2/courses`, `/admin/tests`, `/admin/questions`, `/admin/users` — управление базой курсов, вопросов и пользователей,
- `/admin/logs` — клиентские и серверные логи.

**Публичные эндпоинты статистики** *(анонимные агрегаты, кэш 5 мин, без счётчиков пользователей; счётчики ответов, вопросов, курсов и тестов объединяют `openedu`, `moodle` и `stepik`, а `coveragePercent` / бейдж `coverage` / 4-й столбец карточки показывают покрытие за 7 календарных дней по OpenEdu)*:
- `GET /api/v2/public/stats` — JSON с агрегированными метриками (`verifiedAnswers`, `questions`, `courses`, `tests`, `coveragePercent`, `platforms`, `updatedAt`),
- `GET /api/v2/public/badge/{metric}` — Shields.io endpoint JSON (`verified_answers`, `questions`, `courses`, `tests`, `coverage`),
- `GET /api/v2/public/stats-card.svg?theme=light|dark` — SVG-карточка метрик для README.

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
<summary><b>Структура репозитория (v3.5.0)</b></summary>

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
│   │   └── lms_v3_worker_bridge.js  # Мост Service Worker для LMS V3 запросов (Moodle + Stepik)
│   ├── adapters/
│   │   ├── moodle_v2_content.js     # Гибридный контент-скрипт Moodle V2
│   │   ├── moodle_v2_parser.js      # Парсер и applier 16 типов вопросов Moodle V2
│   │   ├── moodle_legacy_gate.js    # Координация режимов Авто / MooDuSh / SyncShare
│   │   ├── stepik_network_probe.js  # Пассивный перехватчик Stepik API (MAIN world, opt-in)
│   │   ├── stepik_parser.js         # Парсер, канонизация и сопоставление 7 типов Stepik
│   │   ├── stepik_apply.js          # Безопасная вставка ответов и локальный Undo для Stepik
│   │   └── stepik_content.js        # Контент-скрипт Stepik (SPA, StickUI, 📷 скриншот)
│   ├── ui/
│   │   ├── moodush_stick_ui.js      # Единый виджет «палочки» Shadow DOM v2 (поповер + панель)
│   │   ├── moodush_screenshot.js    # Клиент 📷 скриншота вопроса (скрытие UI + буфер обмена)
│   │   └── moodush_update_notice.js # Тихое уведомление об обновлении
│   ├── popup_new.js                 # Логика popup-окна (OpenEdu, Moodle, Stepik и подэкраны)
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
│   ├── popup/popup_new.html         # Интерфейс popup (3 платформы)
│   ├── privacy_policy/index.html    # Политика обработки данных
│   └── reminders.html               # Страница заданий для ручного решения
├── css/
│   ├── popup/popup_new.css          # Стили popup (Astra A + Crisp Sheet, light/dark)
│   └── widgets/                     # Стили Shadow DOM виджета и контекстного меню
├── icons/ & logo_main.png           # Иконки и логотип расширения
├── _locales/                        # Локализация (ru, en)
├── python/
│   ├── app/                         # FastAPI API (V2 + LMS V3 + Public Stats), админ-панель, бот
│   └── tests/                       # Тесты бэкенда (pytest)
├── tests/                           # Тесты расширения (node:test + jsdom)
└── docs/                            # SVG-ассеты, превью виджета и скриншоты для README (не входят в ZIP)
```

</details>

## Ссылки и обратная связь

- **Telegram-канал с новостями и релизами:** [@moodush_news](https://t.me/moodush_news)
- **Telegram-бот для получения токена и статистики:** [@paramext_bot](https://t.me/paramext_bot)
- **Сообщить об ошибке или предложить фичу:** [GitHub Issues](https://github.com/KOSFin/MooDuSh/issues) *(укажите платформу, версию расширения и по возможности скриншот консоли `F12 -> Console`)*
- **Дизайн-система UI v3.4.0+:** [`DESIGN.md`](DESIGN.md)

---

<div align="center">
  <p>Если расширение помогает с тестами — поставьте ⭐ репозиторию!<br>Сделано с ❤️ командой MooDuSh</p>
  <p>Распространяется по лицензии <a href="LICENSE">MIT License with Attribution</a> · Основано на <a href="https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar">оригинальном SyncShare</a></p>
</div>
