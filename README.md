# Herdr RU/EN

Двуязычный макет для настольного Herdr. В правой части верхней панели выберите **RU** или **EN**. Язык меняется сразу и сохраняется при следующем запуске. При первом открытии включён русский.

![Выбор папки проекта, переключатель RU/EN и четыре кнопки агентов в Herdr](preview.png)

Переключаются подписи вкладок и панелей, боковая панель с проектами и агентами, строка состояния, меню **+** и контекстные меню макета. Имена проектов, названия программ и вывод терминала принадлежат самим проектам и программам. Поиск вкладок, общие настройки и системные диалоги открывает сам Herdr.

## Как работать с проектом

1. В боковой панели **Проекты** нажмите **Открыть папку** и выберите каталог со своими файлами. Повторный выбор той же папки возвращает к уже открытым вкладкам проекта. Полный путь виден под вкладками и при наведении на имя проекта.
2. В строке **Добавить агента** нажмите **Codex**, **AGY**, **DeepSeek** или **Claude**. Каждый щелчок открывает отдельную вкладку в корне выбранного проекта. Так несколько агентов могут работать с одними файлами. Если нажать кнопку агента из старой домашней сессии, сначала откроется выбор папки.
3. Нажмите **Файлы**, чтобы посмотреть содержимое папки. При переключении проекта меняются его вкладки, список агентов и дерево файлов. Переход в другой каталог внутри терминала сохраняет выбранную папку проекта.
4. Для копирования текста из консолей и чатов агентов доступны: сочетания клавиш (`Ctrl+C` при выделенном тексте копирует, а без выделения передаётся программе как `^C`; также работают `Ctrl+Shift+C`, `Ctrl+Insert`, `Ctrl+Shift+A` — выделить всё, `Ctrl+Shift+Y` — открыть окно чистого текста для выделения, включая русскую раскладку), контекстное меню по правой кнопке мыши (**Копировать**, **Вставить**, **Выделить всё**, **Текст для копирования…**) и кнопки на верхней панели каждой консоли (при выделении подсвечивается кнопка **Копировать**). В TUI-чатах с захватом мыши прямое выделение работает с удержанием `Shift`, либо через кнопку **Текст для копирования**.

Для проекта на Linux-сервере нажмите **Сервер** рядом с **Открыть папку**. Выберите SSH-подключение из `~/.ssh/config` или введите `user@host`. Проводник начинает с домашней папки на сервере. Можно перейти по вложенным папкам или ввести абсолютный путь и нажать **Открыть папку**. Herdr откроет SSH-терминал в этой папке, а **Файлы** и **Изменения** будут читать выбранный сервер. Для просмотра нужен SSH-вход по ключу с уже подтверждённым ключом хоста. Первый вход можно выполнить через **Открыть SSH-терминал**.

Чтобы дать агентам доступ к SSH-проекту, поставьте галочку **Разрешить SSH агентам** над терминалом. Herdr сохранит выбор для этого пространства. Новые агенты запускаются на вашем компьютере. Они получают адрес и путь к проекту и используют ваш SSH-клиент для команд на сервере. Установите нужные CLI на компьютере, где работает Herdr. Чтобы применить выбор, откройте новую вкладку агента.

Для локального Codex галочка включает сетевой доступ в песочнице на время нового сеанса. В стандартном режиме локальные файлы доступны для чтения. Права на сервере определяет учётная запись SSH.

Раздел **Машины Herdr** показывает подключённые через herdr-core серверы. Для них выбор папки открывает пространство на самом сервере.

Запись `~` в обычном Herdr означает домашнюю папку. В этом макете старые безымянные области в домашней папке отображаются как **Домашняя сессия** с номером и сохраняют свои вкладки.

Для Codex нужен Codex CLI, для AGY — Google Antigravity CLI. Кнопка **Claude** открывает установленный Claude Code с его обычным входом. Кнопка **DeepSeek** запускает тот же клиент через официальный API DeepSeek с моделью Flash. [Инструкция DeepSeek](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/)

При первом нажатии **DeepSeek** в Windows вставьте свой ключ API в скрытое поле в открывшейся вкладке и нажмите **Enter**. Сохранённый ключ зашифрован Windows для вашей учётной записи в `%LOCALAPPDATA%\HerdrCustoms\DeepSeek\api-key.dpapi`. При следующих запусках вкладка открывается сразу. **Shift + щелчок по DeepSeek** позволяет заменить ключ. Если ключ уже задан через `DEEPSEEK_API_KEY`, кнопка использует его до первого сохранения через интерфейс.

На macOS и Linux кнопка использует `DEEPSEEK_API_KEY` или запрашивает ключ на время сессии. В пространстве из раздела **Машины Herdr** кнопка DeepSeek использует установленную на той машине программу с идентификатором `deepseek` из списка программ Herdr.

## Контекст агента

Откройте **Контекст** рядом с кнопками **Файлы** и **Изменения**, выберите агента и отметьте нужные `AGENTS.md` и `SKILL.md`. Панель ищет их в папке проекта, личных каталогах инструкций и среди навыков Herdr. Введите часть пути для поиска или нажмите значок файла справа, чтобы прочитать его. Кнопка **Добавить файл…** позволяет выбрать инструкцию из другой папки на компьютере. Для файла на сервере введите его абсолютный путь и нажмите **Добавить файл с сервера**.

Выбор сохраняется отдельно для каждого проекта и агента. При запуске Herdr передаёт выбранные файлы в первое сообщение. Для объёмного файла агент получает путь и указание прочитать его целиком. В оркестрации каждая роль получает инструкции своего агента вместе с навыком роли. Из настроек роли выбор открывается кнопкой **Контекст агента**.

Выберите вкладку агента и нажмите **В этой вкладке**, чтобы увидеть файлы, которые передал Herdr при запуске или позже через **Добавить в открытый чат**. Эта кнопка доступна, когда агент ожидает задачу. Изменение галочек задаёт контекст для следующих запусков. CLI также может самостоятельно загружать инструкции и навыки. В SSH-проекте файлы проекта берутся с сервера, а личные файлы — с компьютера, на котором запущен агент.

## Поиск в файлах

В открытом текстовом файле нажмите лупу **Найти в файле** или `Ctrl+F` и введите текст. Текущее совпадение выделяется. `Enter` переходит к следующему совпадению, `Shift+Enter` — к предыдущему, `Esc` закрывает строку поиска.

Для поиска по всей папке проекта нажмите лупу в дереве **Файлы** или `Ctrl+Alt+F`. Сочетание `Ctrl+Shift+F` тоже открывает поиск по файлам, а при фокусе в терминале ищет по его выводу.

Кнопки `Aa`, `ab` и `.*` включают учёт регистра, поиск слова целиком и регулярные выражения. Под кнопкой **…** можно включить или исключить файлы по маске, например `*.{js,ts}` или `dist/`. Щёлкните строку результата или выберите её стрелками и нажмите `Enter`. Файл откроется с выделенным совпадением. Кнопка **←** возвращает к результатам.

Для поиска нужен Git на машине проекта. Подходят и обычные папки без репозитория. Поиск учитывает `.gitignore` и пропускает двоичные файлы, `.git` и `node_modules`. При достижении предела выдачи панель предлагает уточнить запрос. За один поиск можно увидеть до 500 совпадений.

## Оркестрация агентов

1. Откройте локальную папку или папку через **Проекты → Сервер**. Выберите **+ → Оркестрация**. В широком окне эта кнопка также видна в строке **Добавить агента**.
2. Для уже написанного кода выберите **Ревью → исправление → тесты**, для новой задачи — **Реализация → ревью → тесты**. Назначьте исполнителя и при необходимости тестировщика.
3. В строке **Раунды ревью** выберите число от 1 до 10. По умолчанию раунд один. Каждый добавленный раунд получает настройки предыдущего. Для любого раунда можно отдельно выбрать ревьюера и модель. Кнопка **×** убирает выбранный раунд и сохраняет порядок остальных.
4. Опишите, какие изменения проверить или сделать, какие файлы входят в задачу и как проверить результат. Нажмите **Запустить команду**.

Исполнитель ведёт задачу в новой вкладке и запускает ревьюеров по очереди через `hc`. Каждый ревьюер самостоятельно проверяет весь заданный объём кода, затем сверяет прежние замечания. Исполнитель исправляет подтверждённые проблемы между раундами.

Если ревью завершилось без подтверждённых замечаний, повтор того же агента с теми же аргументами на неизменённом коде пропускается. Например, в цепочке **AGY → AGY → Claude → AGY** после чистого первого ревью второй AGY пропускается, а Claude проводит своё ревью. Если после Claude код изменился, последний AGY проверит его снова. В отчёте видны номера пропущенных раундов. Назначенный тестировщик запускается в конце.

Режим, число раундов и настройки ролей сохраняются для следующего запуска. При повторном открытии **Оркестрации** в том же проекте поле **Задача** восстанавливает последнее введённое описание, в том числе после ошибки запуска.

Нужны установленные CLI выбранных агентов и их обычный вход. Если агент запрашивает вход или разрешение, откройте его терминал из списка **Агенты проекта**. Навык [herdr-orchestration](mods/herdr-ru-en/skills/herdr-orchestration/SKILL.md) поставляется вместе с макетом.

В SSH-проекте с включённой галочкой **Разрешить SSH агентам** все роли запускаются локально. Исполнитель и помощники работают с выбранной папкой через SSH. В пространстве из раздела **Машины Herdr** роли запускаются на этой машине, где должны быть установлены Herdr Core (`hc`) и нужные CLI. [Herdr Core](https://github.com/herdrdev/herdr-core#install)

Herdr автоматически подбирает навык по роли. Можно назначить любой из доступных CLI.

- **Исполнитель** делает небольшие проверяемые изменения и исправляет подтверждённые дефекты. [Навык разработчика](mods/herdr-ru-en/skills/herdr-developer/SKILL.md) · [Incremental Implementation](https://github.com/addyosmani/agent-skills/blob/main/skills/incremental-implementation/SKILL.md)
- **Ревьюер** проверяет поведение и регрессии, приводит замечания с файлами, строками и условиями воспроизведения. [Навык ревьюера](mods/herdr-ru-en/skills/herdr-reviewer/SKILL.md) · [Google Engineering Practices](https://google.github.io/eng-practices/review/reviewer/looking-for.html)
- **Тестировщик** проверяет итоговые изменения и сообщает выполненные команды, результаты и причины пропуска. [Навык тестировщика](mods/herdr-ru-en/skills/herdr-tester/SKILL.md) · [Verification Before Completion](https://github.com/obra/superpowers/tree/main/skills/verification-before-completion)

## Установка в Windows

Для нового ноутбука с Windows 10/11 x64 скачайте [полный релиз 1.0.1](https://github.com/TheBestRodger/Herdr/releases/download/v1.0.1/Herdr-RU-EN-1.0.1-windows-x64.zip). Извлеките ZIP, запустите `Herdr-RU-EN-Setup.exe` и откройте **Herdr RU-EN** из меню **Пуск**. Установщик включает Herdr App 0.1.20, Core 0.1.23 и макет, использует отдельный профиль и работает без интернета и прав администратора. [Краткая инструкция](INSTALL-RU.txt)

### Добавить макет в уже установленный Herdr

1. Установите настольный [Herdr App](https://herdr.dev/) и откройте его хотя бы один раз. Макет проверен с версией 0.1.18.
2. Скачайте проект или клонируйте репозиторий. Откройте PowerShell в папке, где лежит этот README, и выполните `.\install.ps1`.
3. В Herdr нажмите `Ctrl+,`, откройте **Look** и выберите **Herdr RU/EN**. Сочетание `Ctrl+Shift+L` листает установленные макеты.

Исходники можно редактировать в папке проекта. После сохранения снова выполните `.\install.ps1`, чтобы Herdr подхватил изменения. Скрипт копирует только файлы этого макета. Он находит профиль по `HERDR_APP_HOME`, затем по `XDG_CONFIG_HOME`, а по умолчанию использует `~/.config/herdr-app`.

Для ручной установки скопируйте папку `mods/herdr-ru-en/` в `mods/` профиля, а файлы `layouts/herdr-ru-en.json` и `layouts/herdr-ru-en.png` в его папку `layouts/`. Этот же способ подходит для macOS и Linux. Для возврата к обычному виду выберите **Herdr** в настройках макета.

## English

Under **Projects**, choose **Open folder** and select the directory containing your files. Click **Codex**, **AGY**, **DeepSeek** or **Claude** in the **Add agent** row. Each click opens a tab rooted in the selected project. Reopening the folder selects its existing tabs. **Files** follows the selected project. **Project agents** shows its agent tabs, including tabs waiting for sign-in, and displays live status when the client reports it.

Choose **Server**, select an SSH host or enter `user@host`, and open the project folder. Select **Allow agent SSH access** above the terminal. New agent sessions run on your computer and use your SSH client to work in the selected remote folder. Herdr saves the choice for the space. For Codex, this option enables shell networking for the new session.

Open **Context** beside **Files** and **Changes**, choose an agent and check the `AGENTS.md` and `SKILL.md` files to include. Search by path or use the file icon to preview an instruction. Choices are saved for that project and client, including its orchestration roles. On an agent tab, **In this tab** shows the files Herdr handed to that session. **Add to open chat** sends the current selection to an idle agent. Clients can also load instructions independently.

In an open text file, click the **Find in file** magnifying glass or press `Ctrl+F` and type your query. Press `Enter` for the next match, `Shift+Enter` for the previous match, or `Esc` to close the find bar.

Use the magnifying glass in the **Files** tree or press `Ctrl+Alt+F` to search project contents. Use **Aa**, **ab**, or `.*` for case-sensitive, whole-word, or regex matches. Under **…**, include or exclude paths such as `*.{js,ts}` and `dist/`. Click a match, or use the arrow keys and `Enter`, to open the file at the selected text. **←** returns to the results. Search uses Git on the project machine and also works outside a repository.

**Claude** opens your usual Claude Code session. **DeepSeek** uses Claude Code with DeepSeek's Flash model and endpoint. On Windows the first DeepSeek tab accepts your API key through a masked prompt and protects it with Windows user encryption. Shift-click DeepSeek to replace it.

In a local or server project, choose **+ → Orchestration**. Pick a mode, an implementer and an optional tester. Under **Review rounds**, choose 1–10 rounds (default 1). Each new round copies the preceding reviewer's settings and can use a different agent or model. Use **×** to remove an individual round. Enter the task and choose **Run team**.

Each reviewer independently checks the full scope before verifying prior fixes. After a clean report, the lead skips repeat rounds with the same client and arguments on unchanged code. A different configuration gets its own review, and edits invalidate earlier clean reports. The lead reports skipped round numbers and starts the optional tester after review. All roles work from your computer via SSH in an SSH project. A space on a connected Herdr machine runs the roles through that machine's Herdr Core.

Select **EN** on the tab bar for the English workspace. In Windows, run `.\install.ps1` from the repository folder, then choose **Herdr RU/EN** in **Settings → Look**. For a manual install, copy the contents of `mods/` and `layouts/` into the corresponding folders in your Herdr App profile. Terminal copy works via `Ctrl+C` (copies when text is selected, otherwise passes through to the program), `Ctrl+Shift+C`, `Ctrl+Shift+A` (select all), `Ctrl+Shift+Y` (read-only selectable text view for TUI chats), the right-click context menu, and the copy/paste/text-view toolbar buttons in each pane header.

## Публикация

Полный релиз Windows собирается командой `.\scripts\package-windows.ps1` из Git-ревизии `HEAD` в папку `releases`. Для сборки нужны Inno Setup 6.4.3, Git, Windows PowerShell, системные tar и curl. Через `-IsccPath` можно указать путь к `ISCC.exe`, через `-Revision` — тег или коммит. Параметр `-AssetDirectory` принимает папку с заранее скачанными `herdr-app-windows-x86_64.tar.gz` и `herdr-core-windows-x86_64.zip`. Сборщик сверяет SHA-256 обоих архивов с зафиксированными значениями. [Версии и контрольные суммы](scripts/windows/release.psd1)

В клоне репозитория запустите `node --test tests/workspace.test.mjs` для проверки панелей и операций Git (Node.js 22.15+). После коммита выполните `.\scripts\package-portable.ps1`, чтобы собрать оба portable-архива из `HEAD`. Параметр `-Revision` принимает тег или хеш коммита. Под обоими именами поставляется один комплект с поддержкой локальных и SSH-проектов.

Для галереи опубликуйте проект на GitHub вместе с `RECIPE.md` и `preview.png`, затем добавьте к репозиторию тему `herdr-layout`. [Галерея Herdr](https://herdr.dev/gallery/)

Макет основан на Herdr App 0.1.18 и распространяется по лицензии Apache 2.0. [Лицензия](LICENSE) · [Происхождение файлов](NOTICE)
