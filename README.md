# Herdr RU/EN

Двуязычный макет для настольного Herdr. В правой части верхней панели выберите **RU** или **EN**. Язык меняется сразу и сохраняется при следующем запуске. При первом открытии включён русский.

![Выбор папки проекта, переключатель RU/EN и четыре кнопки агентов в Herdr](preview.png)

Переключаются подписи вкладок и панелей, боковая панель с проектами и агентами, строка состояния, меню **+** и контекстные меню макета. Имена проектов, названия программ и вывод терминала принадлежат самим проектам и программам. Поиск, общие настройки и системные диалоги открывает сам Herdr.

## Как работать с проектом

1. В боковой панели **Проекты** нажмите **Открыть папку** и выберите каталог со своими файлами. Повторный выбор той же папки возвращает к уже открытым вкладкам проекта. Полный путь виден под вкладками и при наведении на имя проекта.
2. В строке **Добавить агента** нажмите **Codex**, **AGY**, **DeepSeek** или **Claude**. Каждый щелчок открывает отдельную вкладку в корне выбранного проекта. Так несколько агентов могут работать с одними файлами. Если нажать кнопку агента из старой домашней сессии, сначала откроется выбор папки.
3. Нажмите **Файлы**, чтобы посмотреть содержимое папки. При переключении проекта меняются его вкладки, список агентов и дерево файлов. Переход в другой каталог внутри терминала сохраняет выбранную папку проекта.

Для проекта на Linux-сервере нажмите **Сервер** рядом с **Открыть папку**. Выберите SSH-подключение из `~/.ssh/config` или введите `user@host`. Проводник начинает с домашней папки на сервере. Можно перейти по вложенным папкам или ввести абсолютный путь и нажать **Открыть папку**. Herdr откроет SSH-терминал в этой папке, а **Файлы** и **Изменения** будут читать выбранный сервер. Кнопки агентов запускают локальные клиенты и передают им адрес и путь для работы через SSH. Для просмотра нужен SSH-вход по ключу с уже подтверждённым ключом хоста. Первый вход можно выполнить через **Открыть SSH-терминал**.

Раздел **Машины Herdr** показывает подключённые через herdr-core серверы. Для них выбор папки открывает пространство на самом сервере.

Запись `~` в обычном Herdr означает домашнюю папку. В этом макете старые безымянные области в домашней папке отображаются как **Домашняя сессия** с номером и сохраняют свои вкладки.

Для Codex нужен Codex CLI, для AGY — Google Antigravity CLI. Кнопка **Claude** открывает установленный Claude Code с его обычным входом. Кнопка **DeepSeek** запускает тот же клиент через официальный API DeepSeek с моделью Flash. [Инструкция DeepSeek](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/)

При первом нажатии **DeepSeek** в Windows вставьте свой ключ API в скрытое поле в открывшейся вкладке и нажмите **Enter**. Сохранённый ключ зашифрован Windows для вашей учётной записи в `%LOCALAPPDATA%\HerdrCustoms\DeepSeek\api-key.dpapi`. При следующих запусках вкладка открывается сразу. **Shift + щелчок по DeepSeek** позволяет заменить ключ. Если ключ уже задан через `DEEPSEEK_API_KEY`, кнопка использует его до первого сохранения через интерфейс.

На macOS и Linux кнопка использует `DEEPSEEK_API_KEY` или запрашивает ключ на время сессии. Для удалённого пространства кнопка DeepSeek использует установленную на той машине программу с идентификатором `deepseek` из списка программ Herdr.

## Оркестрация агентов

1. Откройте локальный проект и выберите **+ → Оркестрация**. В широком окне эта кнопка также видна в строке **Добавить агента**.
2. Для уже написанного кода выберите **Ревью → исправление → тесты**, назначьте **AGY** ревьюером, **Codex** исполнителем, а тестировщика выберите отдельно. Для новой задачи используйте **Реализация → ревью → тесты**. В обоих режимах исполнитель разбирает замечания до запуска тестировщика.
3. Опишите, какие изменения проверить или сделать, какие файлы входят в задачу и как проверить результат. Нажмите **Запустить команду**.

Исполнитель ведёт задачу в новой вкладке и запускает выбранных помощников через `hc` в той же папке проекта. Вкладка исполнителя показывает ход работы и итог. Ревьюер сообщает замечания, а тестировщик указывает команды и их результаты. Если выбрано **Без тестов**, исполнитель пропускает отдельный запуск тестировщика. Выбор режима и ролей сохраняется для следующего запуска.

Нужны установленные CLI выбранных агентов и их обычный вход. Если агент запрашивает вход или разрешение, откройте его терминал из списка **Агенты проекта**. Навык [herdr-orchestration](mods/herdr-ru-en/skills/herdr-orchestration/SKILL.md) поставляется вместе с макетом.

## Установка в Windows

1. Установите настольный [Herdr App](https://herdr.dev/) и откройте его хотя бы один раз. Макет проверен с версией 0.1.18.
2. Скачайте проект или клонируйте репозиторий. Откройте PowerShell в папке, где лежит этот README, и выполните `.\install.ps1`.
3. В Herdr нажмите `Ctrl+,`, откройте **Look** и выберите **Herdr RU/EN**. Сочетание `Ctrl+Shift+L` листает установленные макеты.

Исходники можно редактировать в папке проекта. После сохранения снова выполните `.\install.ps1`, чтобы Herdr подхватил изменения. Скрипт копирует только файлы этого макета. Он находит профиль по `HERDR_APP_HOME`, затем по `XDG_CONFIG_HOME`, а по умолчанию использует `~/.config/herdr-app`.

Для ручной установки скопируйте папку `mods/herdr-ru-en/` в `mods/` профиля, а файлы `layouts/herdr-ru-en.json` и `layouts/herdr-ru-en.png` в его папку `layouts/`. Этот же способ подходит для macOS и Linux. Для возврата к обычному виду выберите **Herdr** в настройках макета.

## English

Under **Projects**, choose **Open folder** and select the directory containing your files. Click **Codex**, **AGY**, **DeepSeek** or **Claude** in the **Add agent** row. Each click opens a tab rooted in the selected project. Reopening the folder selects its existing tabs. **Files** follows the selected project. **Project agents** shows its agent tabs, including tabs waiting for sign-in, and displays live status when the client reports it.

Choose **Server**, select an SSH host or enter `user@host`, browse to a Linux directory, and choose **Open folder**. The project opens an SSH terminal in that folder. Files and Changes use SSH, and local agents get the remote host and path as context.

**Claude** opens your usual Claude Code session. **DeepSeek** uses Claude Code with DeepSeek's Flash model and endpoint. On Windows the first DeepSeek tab accepts your API key through a masked prompt and protects it with Windows user encryption. Shift-click DeepSeek to replace it.

For a local project, choose **+ → Orchestration**. Pick a mode, an implementer, a reviewer and an optional tester. Enter the task and choose **Run team**. The implementer coordinates separate interactive review and test sessions through Herdr Core.

Select **EN** on the tab bar for the English workspace. In Windows, run `.\install.ps1` from the repository folder, then choose **Herdr RU/EN** in **Settings → Look**. For a manual install, copy the contents of `mods/` and `layouts/` into the corresponding folders in your Herdr App profile.

## Публикация

Для галереи опубликуйте проект на GitHub вместе с `RECIPE.md` и `preview.png`, затем добавьте к репозиторию тему `herdr-layout`. [Галерея Herdr](https://herdr.dev/gallery/)

Макет основан на Herdr App 0.1.18 и распространяется по лицензии Apache 2.0. [Лицензия](LICENSE) · [Происхождение файлов](NOTICE)
