# Herdr RU/EN

Двуязычный макет для настольного Herdr. В правой части верхней панели выберите **RU** или **EN**. Язык меняется сразу и сохраняется при следующем запуске. При первом открытии включён русский.

![Переключатель RU/EN и кнопки запуска Codex, AGY и DeepSeek в Herdr](preview.png)

Переключаются подписи вкладок и панелей, боковая панель с пространствами и агентами, строка состояния, меню **+** и контекстные меню макета. Имена проектов, названия программ и вывод терминала принадлежат самим проектам и программам. Поиск, общие настройки и системные диалоги открывает сам Herdr.

## Быстрый запуск агентов

В строке **Запустить** под вкладками нажмите **Codex**, **AGY** или **DeepSeek**. Каждая кнопка открывает новую вкладку в текущей рабочей папке. Для Codex нужен Codex CLI, для AGY — Google Antigravity CLI, для DeepSeek — Claude Code. DeepSeek использует модель Flash и официальный API DeepSeek. [Инструкция DeepSeek](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/)

При первом нажатии **DeepSeek** в Windows вставьте свой ключ API в скрытое поле в открывшейся вкладке и нажмите **Enter**. Сохранённый ключ зашифрован Windows для вашей учётной записи в `%LOCALAPPDATA%\HerdrCustoms\DeepSeek\api-key.dpapi`. При следующих запусках вкладка открывается сразу. **Shift + щелчок по DeepSeek** позволяет заменить ключ. Если ключ уже задан через `DEEPSEEK_API_KEY`, кнопка использует его до первого сохранения через интерфейс.

На macOS и Linux кнопка использует `DEEPSEEK_API_KEY` или запрашивает ключ на время сессии. Для удалённого пространства кнопка DeepSeek использует установленную на той машине программу с идентификатором `deepseek` из списка программ Herdr.

## Установка в Windows

1. Установите настольный [Herdr App](https://herdr.dev/) и откройте его хотя бы один раз. Макет проверен с версией 0.1.18.
2. Скачайте проект или клонируйте репозиторий. Откройте PowerShell в папке, где лежит этот README, и выполните `.\install.ps1`.
3. В Herdr нажмите `Ctrl+,`, откройте **Look** и выберите **Herdr RU/EN**. Сочетание `Ctrl+Shift+L` листает установленные макеты.

Исходники можно редактировать в папке проекта. После сохранения снова выполните `.\install.ps1`, чтобы Herdr подхватил изменения. Скрипт копирует только файлы этого макета. Он находит профиль по `HERDR_APP_HOME`, затем по `XDG_CONFIG_HOME`, а по умолчанию использует `~/.config/herdr-app`.

Для ручной установки скопируйте папку `mods/herdr-ru-en/` в `mods/` профиля, а файлы `layouts/herdr-ru-en.json` и `layouts/herdr-ru-en.png` в его папку `layouts/`. Этот же способ подходит для macOS и Linux. Для возврата к обычному виду выберите **Herdr** в настройках макета.

## English

Click **Codex**, **AGY** or **DeepSeek** below the tabs to launch an agent in the current folder. On Windows, the first DeepSeek tab accepts your API key through a masked prompt and protects it with Windows user encryption. Shift-click DeepSeek to replace it. The DeepSeek session uses Claude Code with DeepSeek's own Flash model and endpoint.

Select **EN** on the tab bar for the English workspace. In Windows, run `.\install.ps1` from the repository folder, then choose **Herdr RU/EN** in **Settings → Look**. For a manual install, copy the contents of `mods/` and `layouts/` into the corresponding folders in your Herdr App profile.

## Публикация

Для галереи опубликуйте проект на GitHub вместе с `RECIPE.md` и `preview.png`, затем добавьте к репозиторию тему `herdr-layout`. [Галерея Herdr](https://herdr.dev/gallery/)

Макет основан на Herdr App 0.1.18 и распространяется по лицензии Apache 2.0. [Лицензия](LICENSE) · [Происхождение файлов](NOTICE)
