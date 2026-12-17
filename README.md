<div align="center">

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg"><img src="docs/assets/hero-light.svg" alt="MooDuSh — OpenEdu &amp; Moodle" width="840" height="104"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest/download/moodush-extension.zip"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-download-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-download-light.svg"><img src="docs/assets/btn-download-light.svg" alt="Скачать MooDuSh ZIP" width="232" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/paramext_bot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-bot-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-bot-light.svg"><img src="docs/assets/btn-bot-light.svg" alt="Токен · @paramext_bot" width="206" height="40"></picture></a>&nbsp;&nbsp;<a href="https://t.me/moodush_news"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/btn-news-dark.svg"><source media="(prefers-color-scheme: light)" srcset="docs/assets/btn-news-light.svg"><img src="docs/assets/btn-news-light.svg" alt="Канал · @moodush_news" width="212" height="40"></picture></a></p>

  <p align="center"><a href="https://github.com/KOSFin/MooDuSh/releases/latest"><img src="https://img.shields.io/github/v/release/KOSFin/MooDuSh?style=flat-square&label=Release&color=0f766e" alt="GitHub Release"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/releases"><img src="https://img.shields.io/github/downloads/KOSFin/MooDuSh/total?style=flat-square&label=Downloads&color=15803d" alt="Total Downloads"></a>&nbsp;<a href="https://github.com/KOSFin/MooDuSh/actions/workflows/extension.yml"><img src="https://img.shields.io/github/actions/workflow/status/KOSFin/MooDuSh/extension.yml?branch=main&label=CI&style=flat-square" alt="Extension CI"></a></p>

  <p align="center"><a href="#возможности"><picture><source media="(prefers-color-scheme: dark)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=dark"><source media="(prefers-color-scheme: light)" srcset="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light"><img src="https://paramext.ruka.me/api/v2/public/stats-card.svg?theme=light" alt="Живая статистика базы MooDuSh: проверенные ответы, вопросы, курсы и покрытие" width="840"></picture></a></p>

</div>

---

<p align="center">
  <sub>
    <b>Содержание:</b>&nbsp;
    <a href="#установка-за-минуту">Установка</a> ·
    <a href="#возможности">Возможности</a> ·
    <a href="#интерфейс">Интерфейс</a> ·
    <a href="#что-нового-в-v340">Что нового в v3.4.0</a> ·
    <a href="#режимы-и-клавиши">Режимы и клавиши</a> ·
    <a href="#правила-и-приватность">Приватность</a> ·
    <a href="#частые-вопросы">FAQ</a> ·
    <a href="#для-разработчиков-и-self-host">Разработчикам</a>
  </sub>
</p>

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

## Возможности

- **OpenEdu** — проверенные ответы, похожие формулировки, поддержка таблиц/drag-and-drop, гибкая автоматизация и напоминания о ручных заданиях.
- **Гибридный Moodle V2** — режимы `Авто / Только MooDuSh / Только SyncShare`, общая палочка и наполнение своей базы.
- **Виджет палочки, группировка и 📷 скриншот** — поповер у вопроса или боковая панель, `[1]..[4]` в одной карточке, опциональный снимок вопроса в буфер и стелс-скрытие.

<details>
<summary><b>Подробнее про OpenEdu</b></summary>

- **Проверенные ответы и резервная статистика** — проверенные решения помечаются зелёным счётчиком подтверждений (`👤 N`) отдельно от популярных выборов других студентов («Не проверено») и неинтерактивных неверных вариантов (зачёркнутый текст, `×N`); похожие формулировки вопросов подсвечиваются с процентом совпадения.
- **Широкая поддержка типов заданий** — одиночный и множественный выбор (`radio` / `checkbox`), текстовые и числовые поля, выпадающие списки, медиа-варианты, таблицы соответствий (`MatchingTable`), задания на сортировку и перетаскивание (`drag-table`, `drag-order`).
- **Гибкая автоматизация** — режимы **Палочка**, **Авто-вставка** и **Авто-прохождение** с выбором точности ответов, опциональным автонажатием «Проверить», переходом к следующему разделу (в том числе только после выполнения текущего) и настраиваемой паузой перехода (по умолчанию `1.8 сек` / `1800 мс`). По умолчанию неподтверждённые и похожие ответы не подставляются автоматически.
- **Напоминания о ручных заданиях** — неподдерживаемые блоки (эссе, внешние интерактивные модули) автоматически сохраняются в **Настройки → Задания для ручного решения**.
- **Устойчивость к сбоям** — локальный кэш ответов, корректная обработка ошибок валидации (`422`) на уровне отдельного вопроса без поломки всей страницы, бережная обработка лимитов сервера (`429`) с обратным отсчётом и ненавязчивая 1-строчная плашка о выходе новой версии.

</details>

<details>
<summary><b>Подробнее про гибридный Moodle V2</b></summary>

- **Авто (MooDuSh + SyncShare)** *(по умолчанию)* — расширение выбирает **одного провайдера на всю страницу попытки**: страницы с классическими legacy-типами (`multichoice`, `shortanswer`, `match` и др.) обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, когда все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (`ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`).
- **Только MooDuSh** — единый виджет `MoodushStickUI` и 📷 скриншот на всех поддерживаемых типах Moodle V2: показывается проверенный бесконфликтный ответ; для большинства типов доступна ручная вставка из виджета, а для `ordering` и `ddwtos` ответ показывается с пометкой **«Введите вручную»**.
- **Только SyncShare** — классический интерфейс SyncShare (`syncshare.naloaty.me/api`), включая legacy-режимы **Авто-вставка** (`Alt+A`) и **Авто-прохождение** с настраиваемой подписью кнопки «Далее» (`Следующая страница` по умолчанию).
- **Пополнять базу MooDuSh** *(включён по умолчанию — в том числе для страниц `review.php` в режиме «Только SyncShare»)* — пока подключён аккаунт и тумблер включён, со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` отправляются нормализованный вопрос, выбранные варианты и признаки оценки. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.

</details>

<details>
<summary><b>Подробнее про интерфейс палочки и 📷 скриншот</b></summary>

- **Единый виджет Shadow DOM v2 (`MoodushStickUI`)** — изолированный от стилей LMS интерфейс в двух режимах: **Всплывающее** (чистый поповер рядом с вопросом без боковой панели) и **Боковая панель** (изменение размера, поиск, фильтры, массовое применение «Применить пустые» / «Заменить всё», реальная отмена `Отменить`, двусторонний скролл, включая кросс-доменные `apps.openedu.ru` iframe, и автоматическая поддержка светлой/тёмной темы).
- **Умная группировка составных пропусков `[1]..[4]`** — под-вопросы одного предложения сворачиваются в одну карточку с пронумерованными слотами, общей кнопкой `Все верные (N)` и одной иконкой `✨ N` у начала блока без изменения ключей БД V2.
- **📷 Скриншот вопроса в буфер обмена (opt-in)** — включается независимо для OpenEdu и Moodle в настройках платформы; перед кадром скрывает все элементы расширения (`0 px` сдвига), обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и копирует его прямо в локальный буфер обмена для вставки в нейросеть.
- **Стелс-скрытие и клавиатура** — мгновенное скрытие/возврат палочки по `Alt+S`, сворачивание панели / закрытие поповера по `Esc`, быстрая навигация `↑` / `↓` / `Enter` и `1–9`.

</details>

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

## Что нового в v3.4.0

<details>
<summary><b>Посмотреть все изменения v3.4.0</b> — чистый Popup без дублей, 2 режима палочки, группировка [1]..[4], 📷 скриншот, Moodle V2 и обновлённый бот</summary>

- **Единый чистый Popup без дублей** — один список `OpenEdu` и `Moodle` с независимыми тумблерами и кнопкой `⚙`; настройки каждой платформы вынесены на свой отдельный экран, главный экран помещается без скролла. Единый вход **«Войти в MooDuSh»** через `@paramext_bot` сразу для обеих платформ; «Свой сервер и диагностика» аккуратно скрыт внутри Настроек.
- **Два режима окна палочки** — переключение между **«Всплывающее»** (чистый поповер рядом с вопросом без боковой панели) и **«Боковая панель»** (изменение размера, поиск, фильтры, двусторонний скролл, включая `apps.openedu.ru` iframe, и массовое применение «Применить пустые» / «Заменить всё»).
- **Группировка пропусков `[1]..[4]` и 📷 скриншот** — составной вопрос с несколькими пропусками отображается одной компактной карточкой и одной кнопкой `✨ 4` на странице (ключи БД не меняются). Опциональная кнопка **📷 скриншота вопроса** (включается в настройках платформы) скрывает UI без сдвига страницы и копирует чистый PNG вопроса в буфер обмена для вставки в нейросеть.
- **Гибридный Moodle V2 + обновлённый бот** — три режима источника на странице `← Moodle`: **Авто (MooDuSh + SyncShare)** по умолчанию, **Только MooDuSh** и **Только SyncShare**. В «Авто» выбирается один провайдер на всю страницу попытки (`MoodushStickUI` и 📷 скриншот работают в **Только MooDuSh** или когда все вопросы на странице кроме эссе/описаний вне legacy-набора SyncShare); пополнение базы (`/api/v3/lms/*`) управляется тумблером **Пополнять базу MooDuSh**. В `@paramext_bot` добавлены 4 быстрые кнопки в `/start`.

</details>

## Режимы и клавиши

Настройки режимов и горячих клавиш вынесены на отдельные экраны платформ (`← OpenEdu`, `← Moodle`), а аккаунт подключается через **[@paramext_bot](https://t.me/paramext_bot)**.

<details>
<summary><b>Режимы работы OpenEdu и Moodle</b></summary>

### Режимы OpenEdu (`← OpenEdu`)

| Режим | Как работает |
|-------|--------------|
| **Палочка** *(по умолчанию)* | Показывает inline-кнопки `✨ N` у вопросов и выбранное окно ответов: **Боковая панель** *(по умолчанию — список, поиск, фильтры, изменение размера, массовое применение «Применить пустые» / «Заменить всё»)* или **Всплывающее** *(компактный поповер у вопроса без боковой панели)*. |
| **Авто-вставка** | Автоматически заполняет найденные проверенные ответы. Настраиваются **Точность ответов** (*Только проверенные здесь* / *Проверенные + похожие* / *Разрешить популярные без проверки*; по умолчанию неподтверждённые и похожие не подставляются автоматически), **Нажимать «Проверить»** и действие **Если ответа нет** (*Остановиться* / *Показать вопрос* / *Перейти дальше*). |
| **Авто-прохождение** | Полностью автоматическое заполнение и отправка ответов с настраиваемым **Переходом к разделу** (*Не переходить* / *После выполнения* / *Всегда*) и **Паузой перехода** (по умолчанию `1.8 сек` / `1800 мс`). |

### Режимы Moodle (`← Moodle`)

| Параметр / Режим | Как работает |
|------------------|--------------|
| **Источник ответов** | **Авто (MooDuSh + SyncShare)** *(по умолчанию: выбирает **одного провайдера на всю страницу попытки** — страницы с классическими legacy-типами `multichoice`, `shortanswer`, `match` и др. обслуживает legacy SyncShare, а страницы, где все вопросы кроме эссе/описаний относятся к типам Moodle V2 вне legacy-набора — `ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`, — ведёт `MoodushStickUI`)*, **Только MooDuSh** *(единый виджет `MoodushStickUI` и 📷 скриншот на всех поддерживаемых типах)* или **Только SyncShare** *(классический интерфейс SyncShare)*. |
| **Окно ответов MooDuSh** | **Всплывающее** *(по умолчанию — только иконка и выпадающее меню у вопроса)* или **Боковая панель** *(используется, когда страницу попытки обслуживает `MoodushStickUI`: в «Только MooDuSh» и в «Авто» на страницах только с типами Moodle V2 вне legacy-набора)*. |
| **Пополнять базу MooDuSh** | Включён по умолчанию *(работает пока подключён аккаунт, в том числе на `review.php` в «Только SyncShare»)*. Выключите тумблер, чтобы полностью прекратить отправку попыток/результатов Moodle в базу MooDuSh. |
| **Палочка** *(по умолчанию)* | В адаптере Moodle V2 показывает проверенный бесконфликтный ответ с ручной вставкой (для `ordering` и `ddwtos` — подсказка **«Введите вручную»**); в legacy SyncShare открывает статистику SyncShare. |
| **Авто-вставка** *(legacy SyncShare)* | Заполняет ответы по статистике SyncShare сразу при открытии страницы теста (**Вставлять ответы при открытии**) или вручную по клавише `Alt+A`. |
| **Авто-прохождение** *(legacy SyncShare)* | Решает тест автоматически через `syncshare.naloaty.me/api` и переходит по кнопке «Далее» (текст кнопки настраивается, по умолчанию `Следующая страница`; запуск/остановка кнопками **Старт** / **Стоп** на текущей вкладке). |

> Собственный адаптер **Moodle V2** поддерживает хоткей показа/скрытия (`Alt+S`) и ручную вставку проверенных ответов из виджета палочки (кроме `ordering` и `ddwtos`, где ответ вводится вручную по подсказке **«Введите вручную»**); режимы **Авто-вставка** (`Alt+A`) и **Авто-прохождение** относятся к пути legacy SyncShare.

</details>

<details>
<summary><b>Горячие клавиши по умолчанию</b></summary>

Сочетания можно переназначить на странице настроек платформы (кликните по полю клавиши и нажмите нужное сочетание; клавиша `Escape` зарезервирована и не может быть назначена именно для двух сочетаний показа/скрытия — **Показать / скрыть палочку** в OpenEdu и **Показать / скрыть** в Moodle).

| Платформа | Действие | Клавиша по умолчанию |
|-----------|----------|----------------------|
| **OpenEdu** | Показать / скрыть палочку полностью (стелс-режим) | `Alt+S` (`Alt+KeyS`) |
| **Moodle** | Показать / скрыть палочку полностью *(Moodle V2 и legacy)* | `Alt+S` (`Alt+KeyS`) |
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

Парсер OpenEdu обновляется декларативным JSON без скачивания JS, 📷 скриншоты не покидают ваш компьютер, а личные данные (ФИО, логины, пароли, cookies) никогда не собираются.

<details>
<summary><b>Подробнее о живых правилах OpenEdu, телеметрии, сборе Moodle V2 и приватности 📷 скриншотов</b></summary>

- **Живые декларативные правила (`GET /v2/openedu/rules`)** — начиная с v3.2.0 сервер отдаёт только JSON-конфигурацию (дополнительные CSS-селекторы, регулярные выражения с валидацией, лимиты, флаги и сервисные уведомления). **Никакой серверный JavaScript не скачивается и не исполняется.** Правила кэшируются локально на **6 часов** с поддержкой `ETag` (`304 Not Modified`); при отсутствии сети используются последние сохранённые или встроенные правила. Принудительно сбросить кэш можно в **Настройки → Свой сервер и диагностика → Сбросить кэш правил**.
- **Приватность и структурная телеметрия OpenEdu** — для поиска и сохранения решений расширение общается с настроенным бэкендом, авторизуясь вашим локально сохранённым токеном. При смене адреса сервера в self-host режиме токен **никогда** не переносится на другой origin. Если парсер встречает неизвестный тип задания или ошибку применения, может отправляться только ограниченный **обезличенный скелет DOM** (теги, очищенные классы/ID, типы контролов, размеры таблиц) и счётчики результата применения (*полностью*, *частично*, *не применено*).
  - **Никогда не собираются:** ФИО, логины, пароли, cookies, токены, скрипты, стили, тексты вопросов и введённые вами ответы в структурной телеметрии.
  - Email, телефоны, длинные числовые ID, хэши и секретоподобные строки автоматически маскируются; при желании сбор снимков и метрик отключается серверными флагами.
- **Moodle V2 first-party сбор (`/api/v3/lms/*`)** — при подключённом аккаунте и включённом тумблере **Пополнять базу MooDuSh** *(включён по умолчанию — в том числе для страниц `review.php` в режиме «Только SyncShare»)* расширение отправляет со страниц `attempt.php` и `review.php` в `/api/v3/lms/*` нормализованное содержимое вопроса, выбранные варианты и признаки оценки для проверки верных ответов (без перехвата сторонних API). Запросы авторизуются вашим Bearer-токеном; на сервере сохраняется стабильный псевдонимный HMAC-хэш от идентификатора пользователя, а **ФИО, логины, пароли и cookies никогда не собираются**. Чтобы полностью отключить отправку попыток и результатов Moodle в MooDuSh, выключите **Пополнять базу MooDuSh** на странице **← Moodle**.
- **📷 Кнопка скриншота вопроса (opt-in)** — выключена по умолчанию и даже не добавляется в DOM, пока вы не включите её в настройках платформы (независимо для OpenEdu и Moodle). Запускается только по вашему клику, скрывает элементы расширения (`0 px` сдвига), обрезает PNG вопроса локально внутри Service Worker (`OffscreenCanvas`) и кладёт изображение **только в локальный буфер обмена** — на сервер скриншоты не отправляются.

</details>

## Частые вопросы

> **Известные ограничения OpenEdu:** интерактивные и творческие XBlock-задания (`openassessment`, `jsinput`, `lti`/`lti_consumer`, `drag-and-drop-v2`, `peerinstruction`) не заполняются автоматически — при встрече с ними MooDuSh сохраняет ссылку на страницу в **Настройки → Задания для ручного решения**.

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
- Обновите страницу (`F5`) и убедитесь, что расширение включено в `chrome://extensions`.

</details>

<details>
<summary><b>Как переключить «Всплывающее у вопроса» / «Боковая панель» и включить 📷 скриншот?</b></summary>

Откройте popup MooDuSh и нажмите на нужную платформу (**OpenEdu** или **Moodle**, либо иконку `⚙` справа):
- В блоке **Окно ответов** выберите **Всплывающее** (только иконка `✨` и выпадающее меню у вопроса) или **Боковая панель** (закреплённая панель со списком, поиском и «Применить пустые»).
- Чтобы добавить кнопку 📷 для копирования скриншота вопроса в буфер обмена (для вставки в нейросеть), включите тумблер **Кнопка скриншота вопроса** — он настраивается независимо для OpenEdu и Moodle.

</details>

<details>
<summary><b>Как работает гибридный режим Moodle V2 («Авто (MooDuSh + SyncShare)»)?</b></summary>

В режиме **Авто (MooDuSh + SyncShare)** *(по умолчанию)* расширение выбирает **одного провайдера на всю страницу попытки**: страницы, содержащие классические legacy-типы (`multichoice`, `shortanswer`, `match` и др.), обслуживает legacy SyncShare, а единый виджет `MoodushStickUI` и 📷 скриншот берут страницу на себя, если все вопросы на ней (кроме эссе и описаний) относятся к типам Moodle V2 вне legacy-набора (`ddwtos`, `ordering`, `oumultiresponse`, `randomsamatch`). Для большинства типов Moodle V2 доступна ручная вставка из виджета, а для `ordering` и `ddwtos` ответ выводится с пометкой **«Введите вручную»**. Параллельно, пока подключён аккаунт и включён тумблер **Пополнять базу MooDuSh**, со страниц `attempt.php` и `review.php` в базу MooDuSh отправляются нормализованные вопросы, выбранные варианты и признаки оценки. Чтобы всегда использовать `MoodushStickUI` и 📷 скриншот, выберите **Только MooDuSh**; чтобы оставить только классический SyncShare без отправки данных в MooDuSh, выберите **Только SyncShare** и выключите **Пополнять базу MooDuSh**.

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

**Публичные эндпоинты статистики** *(анонимные агрегаты, кэш 5 мин)*:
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
<summary><b>Структура репозитория (v3.4.0)</b></summary>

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
- **Сообщить об ошибке или предложить фичу:** [GitHub Issues](https://github.com/KOSFin/MooDuSh/issues) *(укажите платформу, версию расширения и по возможности скриншот консоли `F12 -> Console`)*
- **Дизайн-система UI v3.4.0+:** [`DESIGN.md`](DESIGN.md)

---

<div align="center">
  <p>Если расширение помогает с тестами — поставьте ⭐ репозиторию!<br>Сделано с ❤️ командой MooDuSh</p>
  <p>Распространяется по лицензии <a href="LICENSE">MIT License with Attribution</a> · Основано на <a href="https://chromewebstore.google.com/detail/syncshare/lngijbnmdkejbgnkakeiapeppbpaapib?hl=ru&utm_source=ext_sidebar">оригинальном SyncShare</a></p>
</div>
