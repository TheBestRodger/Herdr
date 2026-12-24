# Herdr RU/EN

Двуязычный макет для настольного Herdr. В правой части верхней панели выберите **RU** или **EN**. Язык меняется сразу и сохраняется при следующем запуске. При первом открытии включён русский.

![Herdr RU/EN в теме Night Run с индикаторами агентов и панелью изменений, демонстрационный проект](preview.png)

Переключаются подписи вкладок и панелей, боковая панель с проектами и агентами, строка состояния, меню **Запуск** и контекстные меню макета. Имена проектов, названия программ и вывод терминала принадлежат самим проектам и программам. Поиск вкладок, общие настройки и системные диалоги открывает сам Herdr.

Для подписей интерфейса макет использует Geist из Herdr. Терминалы, включая вкладки Claude Code и других CLI-агентов, используют Cascadia Mono из комплекта макета. Размер текста можно менять в настройках Herdr.

## Night Run

В **Night Run** вы найдёте агентов под списком проектов. Если агенту нужен ответ, рядом с ним появится янтарный восклицательный знак. Голубое кольцо означает работу, зелёная галочка — завершение, серый кружок — ожидание новой задачи. **Нет статуса** означает, что клиент ещё не прислал состояние.

Справа от каждого проекта видны точки агентов. Дробь показывает, сколько из них работает сейчас. Например, **2/5** означает, что двое из пяти в работе. Для групп больше четырёх рядом с точками указан остаток. Наведите указатель, чтобы увидеть все состояния.

У трёх и более агентов с разными состояниями появляется сводка. Длина сегмента показывает долю агентов в этом состоянии. Наведите указатель, чтобы увидеть процент. Нажмите на число для перехода к агенту, повторите для следующего. В узком или низком окне остаётся список. Меню у заголовка **Агенты** переключает сортировку по приоритету и по вкладкам.

Строка состояния идёт по всей ширине окна под **Историей** и **Настройками**. Слева видно число агентов текущего проекта, в центре **Лимиты** показывают наименьший доступный остаток для каждого клиента. При нехватке места первыми видны самые низкие проценты. Нажмите **Лимиты**, чтобы увидеть все периоды, время сброса, баланс или причину отсутствия данных. В подробной сводке длина полосы показывает остаток лимита, вертикальная черта — долю времени до сброса.

В **Settings → Look** можно выбрать **Light → paper** или **Dark → herdr-night-run**. Herdr запоминает темы отдельно. [Посмотреть светлый макет с английскими подписями](layouts/previews/workspace-light.png).

Ещё варианты из [галереи Herdr](https://herdr.dev/gallery/) — [Islands](https://github.com/Yofukashiya/herdr-islands) с сеткой и радаром агентов, [Telemetry](https://github.com/kyujonglee/herdr-telemetry) со сводками по сессиям и [Expanse Flight Deck](https://github.com/avihut/herdr-expanse) с панелью экипажа. Устанавливать эти проекты для Night Run не требуется.

## Как работать с проектом

1. Нажмите **Открыть папку** на [стартовом экране](layouts/previews/welcome.png) или значок папки с плюсом у заголовка **Проекты**. Повторный выбор папки возвращает к открытым вкладкам. У одноимённых проектов под названием виден путь. Наведите указатель, чтобы прочитать его целиком.
2. Нажмите **Запуск** рядом с вкладками и выберите клиента. В локальных и SSH-проектах при открытом меню можно нажать `1` для Codex, `2` для AGY, `3` для DeepSeek или `4` для Claude. Клиент откроется в отдельной вкладке. Для старой домашней сессии макет сначала предложит выбрать папку.
3. Нажмите **Файлы**, чтобы посмотреть содержимое папки. При переключении проекта меняются его вкладки, список агентов и дерево файлов. Переход в другой каталог внутри терминала сохраняет выбранную папку проекта.
4. Для копирования текста из консолей и чатов агентов доступны: сочетания клавиш (`Ctrl+C` при выделенном тексте копирует, а без выделения передаётся программе как `^C`; также работают `Ctrl+Shift+C`, `Ctrl+Insert`, `Ctrl+Shift+A` — выделить всё, `Ctrl+Shift+Y` — открыть окно чистого текста для выделения, включая русскую раскладку), контекстное меню по правой кнопке мыши (**Копировать**, **Вставить**, **Выделить всё**, **Текст для копирования…**) и кнопки на верхней панели каждой консоли (при выделении подсвечивается кнопка **Копировать**). В TUI-чатах с захватом мыши прямое выделение работает с удержанием `Shift`, либо через кнопку **Текст для копирования**.

Для проекта на Linux-сервере нажмите **Выбрать сервер** на стартовом экране или значок сервера в разделе **Проекты**. Выберите SSH-подключение из `~/.ssh/config` или введите `user@host`. Проводник начинает с домашней папки на сервере. Можно перейти по вложенным папкам или ввести абсолютный путь и нажать **Открыть папку**. Herdr откроет SSH-терминал в этой папке, а **Файлы** и **Изменения** будут читать выбранный сервер. Для просмотра нужен SSH-вход по ключу с уже подтверждённым ключом хоста. Первый вход можно выполнить через **Открыть SSH-терминал**.

Чтобы дать агентам доступ к SSH-проекту, поставьте галочку **Разрешить SSH агентам** в меню **Запуск**. Herdr сохранит выбор для этого пространства. Новые агенты запускаются на вашем компьютере. Они получают адрес и путь к проекту и используют ваш SSH-клиент для команд на сервере. Установите нужные CLI на компьютере, где работает Herdr. Чтобы применить выбор, откройте новую вкладку агента.

Для локального Codex галочка включает сетевой доступ в песочнице на время нового сеанса. В стандартном режиме локальные файлы доступны для чтения. Права на сервере определяет учётная запись SSH.

Раздел **Машины Herdr** показывает подключённые через herdr-core серверы. Для них выбор папки открывает пространство на самом сервере.

Запись `~` в обычном Herdr означает домашнюю папку. В этом макете старые безымянные области в домашней папке отображаются как **Домашняя сессия** с номером и сохраняют свои вкладки.

Меню **Запуск** можно открыть и через палитру команд (по умолчанию `Ctrl+Shift+P` в Windows). Под именами Codex и AGY видны модель и глубина рассуждений. Шестерёнка открывает параметры клиента. На машине Herdr список клиентов и их команды определяет сама машина. Пункты для рабочих деревьев доступны в репозиториях Git на локальном компьютере и машинах Herdr.

Для Codex нужен Codex CLI, для AGY — Google Antigravity CLI. Кнопка **Claude** открывает установленный Claude Code с его обычным входом. Кнопка **DeepSeek** запускает тот же клиент через официальный API DeepSeek с моделью Flash. [Инструкция DeepSeek](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/)

По умолчанию терминал **Codex** запускает **GPT-6.3 Astra** с глубиной рассуждений `max`, а **AGY** — **Gemini 4 Neon** с глубиной `xhigh`. Для Astra также доступна глубина **Длительная** (`persistent`). Кнопка **Модели из CLI** читает локальный файл `~/.codex/models_cache.json` и добавляет видимые модели GPT с поддерживаемыми уровнями рассуждений. Выбор сохраняется и для ролей оркестрации. Загрузка доступна в локальных и SSH-проектах. Доступность модели на машине Herdr зависит от её клиента и учётной записи.

В новых вкладках **Codex**, включая роли оркестрации, Herdr запрашивает максимальное контекстное окно модели. Для GPT-6.3 Astra это **872 000 токенов**. Кнопка **Модели из CLI** обновляет лимиты из поля `max_context_window` в кэше. Строка состояния Codex показывает остаток в процентах и размер окна. Команда `/status` показывает также число занятых токенов. Эти параметры действуют только при запуске из Herdr и не меняют общий `config.toml`.

Для **Лимитов** нужен Node.js. Если Windows не находит `node` при запуске Herdr из ярлыка, макет пробует версию по умолчанию из `fnm`. Чтобы повторить проверку, откройте **Лимиты** и нажмите **↻**.

В Windows включите рабочий туннель перед запуском **AGY**. Для вкладок и проверки лимитов Herdr использует один скрипт запуска. По умолчанию он задаёт `HTTP_PROXY` и `HTTPS_PROXY` равными `http://127.0.0.1:10809`, задаёт `NO_PROXY=localhost,127.0.0.1,::1` и удаляет `AG_LS_PROXY`.

Для своих настроек скопируйте `mods/herdr-ru-en/agy-proxy.json` в `agy-proxy.local.json` рядом с ним в установленном профиле. Укажите адрес прокси в `url`, исключения в `noProxy` и при необходимости путь к программе запуска AGY в `launcher`. При обновлении макета локальный файл сохраняется.

При первом нажатии **DeepSeek** в Windows вставьте свой ключ API в скрытое поле в открывшейся вкладке и нажмите **Enter**. Сохранённый ключ зашифрован Windows для вашей учётной записи в `%LOCALAPPDATA%\HerdrCustoms\DeepSeek\api-key.dpapi`. При следующих запусках вкладка открывается сразу. В меню **Запуск** есть действие **Заменить API-ключ DeepSeek**. **Shift + щелчок по DeepSeek** тоже позволяет заменить ключ. Если ключ уже задан через `DEEPSEEK_API_KEY`, кнопка использует его до первого сохранения через интерфейс.

На macOS и Linux кнопка использует `DEEPSEEK_API_KEY` или запрашивает ключ на время сессии. В пространстве из раздела **Машины Herdr** кнопка DeepSeek использует установленную на той машине программу с идентификатором `deepseek` из списка программ Herdr.

## Как вернуться к чату после перезагрузки

После перезагрузки [Herdr Core](https://github.com/herdrdev/herdr-app#readme) возвращает сохранённые вкладки в их папки. Если агент не передал команду возобновления, во вкладке откроется обычная оболочка. В Windows это может быть PowerShell. Переписка остаётся в истории самого клиента.

1. Нажмите **История** внизу слева или найдите **История чатов и рабочих областей** в палитре команд (`Ctrl+Shift+P`).
2. Откройте **Этот проект** или **Все чаты**. Найдите диалог по заголовку, дате, агенту, папке или ID. **Возобновить** откроет выбранный диалог в новой вкладке в исходной папке. Задача и файлы контекста повторно не отправляются.
3. В разделе **Рабочие области** можно перейти к открытому проекту или заново открыть папку закрытого. Для SSH-проекта сначала откройте его и включите **Разрешить SSH агентам**. Доступ проверяется при каждом возобновлении.

Для списка чатов нужен Node.js 22.15 или новее. При открытии окна макет читает локальные индексы Codex, AGY, Claude Code и отдельного профиля DeepSeek. В `shared.json` сохраняются названия и пути рабочих областей, имена машин, адреса и идентификаторы SSH-проектов. Срок хранения переписок определяет клиент. Удалённые чаты, архив Codex, вывод старого терминала и незавершённые запуски оркестрации в список не входят.

Если клиента нет в списке или он работает на отдельной машине Herdr, откройте терминал в папке проекта на этой машине. Используйте [`codex --no-daemon resume`](https://developers.openai.com/codex/cli/reference/#codex-resume), [`claude --resume`](https://code.claude.com/docs/en/cli-reference) или [`/resume` в AGY](https://antigravity.google/docs/cli/commands/resume/). Для поиска по всем папкам Codex добавьте `--all`.

## Контекст агента

Откройте **Контекст** рядом с **Файлами** и **Изменениями** и выберите CLI. В разделе **Все файлы** Herdr показывает `AGENTS.md`, `AGENTS.override.md` и `SKILL.md` из проекта, родительских папок, личных каталогов и комплекта Herdr. В SSH-проекте **Профиль на сервере** и **Этот компьютер** показаны отдельно. Введите часть пути для поиска. Значок файла справа открывает предпросмотр. Нажмите название группы, чтобы свернуть её. Поиск показывает совпадения и в свёрнутых группах.

### Правила разработки

В начале списка можно включить два встроенных навыка. Они поставляются с Herdr RU/EN и работают без отдельного `AGENTS.md` в проекте, домашней папке или на сервере.

- [Разработка и саморевью](mods/herdr-ru-en/skills/software-engineering/SKILL.md) помогает проследить влияние правки на всю систему, проверить совместимость и отказы, выбрать тесты и перечитать итоговый diff.
- [Проверки Python](mods/herdr-ru-en/skills/python-anti-patterns/SKILL.md) охватывают импорты, типы, исключения, ресурсы, асинхронный код и запуск приложения.

Нажмите **☆** у правила, чтобы выбранный CLI получал его по умолчанию во всех проектах. Галочка слева показывает, что получит этот CLI в текущем проекте. Снимите её для исключения, например на одном сервере. Повторное нажатие **★** отключает правило по умолчанию. При смене значения по умолчанию текущий проект принимает его, явные настройки других проектов сохраняются.

Например, для Codex можно отметить **★** у общего навыка и поставить галочку у **Проверок Python** только в Python-проекте. Выбор действует при обычном запуске и в оркестрации. Для открытого сеанса нажмите **Добавить в открытый чат**, когда агент ждёт задачу.

### Файлы из других папок

Например, проект находится на сервере в `/srv/app`, а общие инструкции лежат в `/opt/team`.

1. Нажмите **Папка на сервере…**. Перейдите в `/opt/team` через проводник или введите путь и нажмите **Перейти**. Кнопка **Домой** открывает домашнюю папку пользователя SSH.
2. Нажмите **Добавить папку для поиска**. Отметьте нужные файлы, например `/opt/team/AGENTS.md` и `/opt/team/skills/deploy/SKILL.md`. Проверьте набор в разделе **Выбрано**.
3. Включите **Разрешить SSH агентам** и запустите CLI. Если агент уже открыт и ждёт задачу, нажмите **Добавить в открытый чат**. В разделе **В этой вкладке** можно посмотреть, что Herdr передал именно этому сеансу.

Для одного файла можно сразу ввести путь, например `~/rules/AGENTS.md`, в поле поиска и нажать **Добавить файл с сервера**. Кнопка **Файл с компьютера…** выбирает локальный файл для SSH-проекта. В локальном проекте доступны **Добавить папку…** и **Добавить файл…**.

Папки поиска сохраняются для проекта на выбранном сервере. Нажмите **Обновить**, чтобы найти новые файлы в подпапках. Крестик рядом с папкой убирает её из поиска. Галочки сохраняются отдельно для каждого CLI. Снимите галочку в **Выбрано**, чтобы исключить файл из следующих запусков. Это не удаляет файл с диска и не отзывает уже переданные инструкции.

При запуске или отправке в чат Herdr заново читает отмеченные файлы и передаёт их в сообщении. Для объёмных файлов он указывает путь и просит прочитать их целиком. Локальный CLI получает адрес сервера и указание открывать связанные файлы навыка по SSH относительно исходного `SKILL.md`. Рабочая папка проекта остаётся прежней. CLI может самостоятельно загрузить другие инструкции и навыки.

В оркестрации роли одного клиента используют общий выбор. Herdr автоматически назначает ролевые навыки и пропускает их копии в дополнительных файлах. Выбор для обычного запуска сохраняется. Из настроек роли откройте **Контекст агента**.

## Редактор файлов

Правая панель общая для **Файлов**, **Изменений** и **Контекста**. Потяните её левую границу, чтобы изменить пропорции. На узком экране подписи кнопок заменяются значками, затем остаётся одно меню панелей. Если панель и вкладка рядом не помещаются, панель занимает всю рабочую область. Чтобы вернуться к вкладке, нажмите на её имя или крестик в заголовке панели.

Щелчок по имени файла открывает быстрый просмотр. Нажмите **↗** справа от имени или **Редактировать ↗** в просмотре, чтобы открыть файл в отдельной вкладке рядом с терминалом. Выделение из просмотра переносится в редактор. Повторное открытие возвращает к уже открытой вкладке.

Внизу редактора доступны поиск `Ctrl+F`, перенос длинных строк **↩**, перечитывание с диска **↻** и сохранение `Ctrl+S`. Точка на вкладке отмечает несохранённые правки. Если другой редактор или агент уже изменил файл на диске, Herdr остановит запись. Можно скопировать свои правки и перечитать файл.

Редактировать можно локальные текстовые файлы UTF-8 до 1 МиБ. Файлы SSH и удалённых машин открываются для чтения. Черновики живут в памяти текущего сеанса. Перед выходом из Herdr сохраните нужные изменения.

Для файлов в режиме просмотра и документов без правок подсветка подстраивается под смену темы. Если вы уже редактировали текст, текущие цвета сохраняются вместе с историей отмены до перечитывания файла.

## Изменения Git

Нажмите **+** у файла, чтобы перенести его в раздел **К коммиту**, или **−**, чтобы убрать. Кнопки **+ Все** и **− Все** работают со всей группой. Введите сообщение и нажмите **Создать коммит**. В коммит войдут только подготовленные изменения. Черновик сообщения хранится отдельно для каждого проекта в памяти сеанса.

Строка **Всего** показывает число файлов и итоговые **+** и **−** относительно последнего коммита, включая новые текстовые файлы. Двоичные файлы входят в число файлов. У групп **К коммиту** и **Вне коммита** свои суммы. Если вы дважды правили одну строку, до и после добавления файла в индекс, общий итог учитывает окончательный вариант. Если часть строк не удалось посчитать, вместо «Всего» появится «Учтено».

В открытом коммите видны его собственные суммы. Полосы сравнивают объём правок с самым большим изменением в списке. На узкой панели остаются числа.

Нажмите имя файла, чтобы развернуть сравнение. Стрелки справа переключают файлы одной группы, значок списка и `Esc` возвращают к изменениям. **Граф коммитов** можно свернуть. Ветка в заголовке меняет рабочую ветку, а выбор ветки у графа меняет только просматриваемую историю.

## Поиск в файлах

В открытом текстовом файле нажмите лупу **Найти в файле** или `Ctrl+F` и введите текст. Текущее совпадение выделяется. `Enter` переходит к следующему совпадению, `Shift+Enter` — к предыдущему, `Esc` закрывает строку поиска.

Для поиска по всей папке проекта нажмите лупу в дереве **Файлы** или `Ctrl+Alt+F`. Сочетание `Ctrl+Shift+F` тоже открывает поиск по файлам, а при фокусе в терминале ищет по его выводу.

Кнопки `Aa`, `ab` и `.*` включают учёт регистра, поиск слова целиком и регулярные выражения. Под кнопкой **…** можно включить или исключить файлы по маске, например `*.{js,ts}` или `dist/`. Щёлкните строку результата или выберите её стрелками и нажмите `Enter`. Файл откроется с выделенным совпадением. Кнопка **←** возвращает к результатам.

Для поиска нужен Git на машине проекта. Подходят и обычные папки без репозитория. Поиск учитывает `.gitignore` и пропускает двоичные файлы, `.git` и `node_modules`. При достижении предела выдачи панель предлагает уточнить запрос. За один поиск можно увидеть до 500 совпадений.

## Оркестрация агентов

1. Откройте локальный или серверный проект и нажмите **Ctrl+Alt+O** (в русской раскладке **Ctrl+Alt+Щ**) или **Запуск → Оркестрация**.
2. Откройте **Пайплайны** и выберите шаблон. Можно собрать команду вручную. Для готового кода начните с ревью, для новой задачи — с реализации.
3. В строке **Раунды ревью** выберите от 1 до 10 проверок. Каждый новый раунд копирует предыдущий. Нажмите строку с моделью, чтобы настроить параметры и фокус ревью. Кнопки **↑** и **↓** меняют порядок, **×** удаляет раунд.
4. Оставьте **Herdr · монитор** для управления из окна запуска или выберите **Ведущий агент**. Откройте **План запуска**, чтобы сверить модели, права и файлы контекста. Herdr проверит наличие CLI на компьютере, где будут работать агенты. Войти в аккаунт можно при запуске клиента.
5. Опишите задачу, файлы и критерии приёмки. Нажмите **Запустить команду** или **Ctrl+Enter**.

Редактор оркестрации и монитор можно перемещать за заголовок. Потяните за правый край, чтобы изменить ширину, за нижний — высоту, за правый нижний угол — оба размера. Herdr запоминает размеры этих окон отдельно. Двойной щелчок по углу возвращает исходный размер.

### Готовые и свои пайплайны

| Шаблон | Как работает команда |
| --- | --- |
| **Быстрая правка** | Две сессии Codex для ревью и исправлений, без отдельного тестировщика. |
| **Новая функция** | GPT-6.3 Astra пишет код, Claude проверяет корректность, Codex тестирует. |
| **Согласование PR · Codex + Neon** | Codex и Gemini 4 Neon независимо проверяют PR, затем обсуждают замечания. Astra вносит согласованные исправления, Codex проверяет результат. |
| **Параллельное ревью** | AGY проверяет корректность, Claude — безопасность, Codex — производительность. GPT-6.3 Astra исправляет подтверждённые проблемы, Codex тестирует. |

Чтобы повторно использовать свои настройки, откройте **Пайплайны**, введите название и нажмите **Сохранить команду**. Сохраняются режим, порядок, фокус ревью, выбранные клиенты, их модели, глубина рассуждений и права. Задача и контекст остаются в текущем проекте. Выбор шаблона применяет настройки без запуска. Вернуть предыдущую конфигурацию можно через **Пайплайны → Отменить выбор** до закрытия формы.

### Кто управляет запуском

По умолчанию выбран **Herdr · монитор**. Herdr через Core запускает каждую роль в отдельном терминале, проверяет ответы и переключает этапы. Одновременно работают до трёх агентов. В первом сообщении каждый получает задачу, выбранные правила разработки, личные и проектные инструкции и навык своей роли. Для обсуждения и повторных проверок Herdr возвращается в те же терминалы. Ревьюеры получают указание работать только на чтение. Код меняет исполнитель.

В режиме **Ведущий агент** исполнитель сам запускает помощников через `hc` по [инструкции](mods/herdr-ru-en/skills/herdr-orchestration/SKILL.md). Для личных и проектных файлов, выбранных только для помощников, Herdr передаёт ведущему лишь пути и расположение. Каждый помощник читает назначенные ему файлы сам. На машине Herdr ведущий передаёт помощникам текст выбранных встроенных правил, поскольку файлы макета находятся на вашем компьютере. Права доступа к файловой системе задаёт среда запуска. Для подсчёта голосов в локальных и SSH-проектах ведущий может использовать [скрипт Node.js](mods/herdr-ru-en/review-consensus.cjs). На машине Herdr или без Node.js ведущий считает голоса сам.

### Как пользоваться монитором

| [Ход ревью](layouts/previews/pipeline.png) | [Выбор спорной правки](layouts/previews/consensus.png) |
| --- | --- |
| ![Ревьюеры работают в параллельных терминалах. Демонстрационные данные](layouts/previews/pipeline.png) | ![Аргументы Codex и Neon по одной правке. Демонстрационные данные](layouts/previews/consensus.png) |

В окне видны текущий этап, модели, состояние и время работы каждой роли. Если клиент сообщает процент выполнения, он виден рядом со статусом и на полосе под ролью. Если Core передаёт расход токенов для всех запущенных ролей, внизу показана сумма. В остальных случаях **Оценка входных токенов** учитывает только длину сообщений, отправленных Herdr. По ней нельзя определить стоимость запуска.

- **↗** открывает терминал роли. При статусе **Нужно внимание** проверьте запрос на вход или разрешение. При ошибке устраните причину и нажмите **Повторить** у нужной роли. Неполный ответ требует проверки, даже если агент уже ждёт новую задачу.
- Монитор ждёт ответ на каждом шаге до 30 минут. Для роли Codex с явно выбранным уровнем **Длительная** (`persistent`) этот срок составляет 24 часа. После тайм-аута **Повторить** возобновляет наблюдение за тем же терминалом.
- **Свернуть** оставляет компактную строку статуса. **Пауза** приостанавливает выдачу новых заданий. Уже запущенные агенты продолжают работу. **Возобновить** возвращает команду к плану.
- **Отмена** прекращает выдачу заданий и отправляет работающим агентам запрос на прерывание. Внесённые изменения остаются в проекте.

Для повторной отправки клиент должен сообщить Herdr Core, что готов принять запрос. Если клиент не передаёт статус, проверьте его терминал. Монитор хранит состояние в памяти до смены макета или закрытия Herdr. Он не создаёт журналы, отчёты или резервные копии. Обычная история терминалов и настройки проекта сохраняются по правилам Herdr.

### Порядок проверок

Каждый ревьюер проверяет весь объём задачи. **Фокус ревью** помогает дополнительно проверить корректность, безопасность, производительность или покрытие тестами. Для проверки без изменений укажите в задаче «Только ревью, код не менять». Это указание действует при любой стратегии, в том числе после согласования и при повторной проверке.

- **По очереди** — исполнитель проверяет и исправляет замечания между раундами. В режиме монитора выполняются все назначенные раунды.
- **Параллельно** — одновременно работают до трёх ревьюеров. Исполнитель получает замечания после завершения всех раундов.
- **Согласование** — два или больше ревьюеров независимо проверяют код, затем обсуждают общий список замечаний. До конца обсуждения оставьте проверяемую версию кода без изменений.

Тестировщик, если назначен, сообщает результат каждой обязательной проверки. Для успеха нужны все результаты со статусом `passed`. Если проверка заблокирована, устраните указанную причину и нажмите **Повторить**. Монитор сверит новый отчёт со списком уже заявленных обязательных проверок.

Если тесты упали и задача разрешает правки, выберите **Исправить и проверить → Продолжить**, чтобы поручить исполнителю исправление и повторить проверку. **Остановить запуск → Продолжить** завершает запуск со статусом **Отменено**. Если повторная проверка не прошла, откройте терминал тестировщика, разберите причину и нажмите **Повторить**.

### Как согласовать замечания к PR

Откройте **Пайплайны → Согласование PR · Codex + Neon** или выберите **Согласование** при двух и более раундах. В поле **Границы PR** можно указать базу и цель, например «Сравнить с main. В этом PR исправляем только пагинацию поиска». Поле действует на один запуск.

В режиме монитора Herdr объединяет совпадающие замечания, присваивает им номера и передаёт всем ревьюерам один список без имён авторов. На этапе **Сверка** каждый участник обосновывает свой голос по каждому пункту. На этапе **Обсуждение** ревьюеры один раз пересматривают спорные замечания с учётом аргументов коллег.

| Решение | Что произойдёт |
| --- | --- |
| Все выбрали `fix` | Исполнитель проверяет замечание по коду и исправляет подтверждённый дефект в границах задачи. |
| Все выбрали `extra` | Улучшение необязательно для этого PR. |
| Все выбрали `out` | Задача выходит за границы PR. |
| Все выбрали `reject` | Ревьюеры опровергли замечание. |
| Голоса различаются или есть `unsure` | После обсуждения решение остаётся за вами. |
| Ответ отсутствует или неполон | Herdr ждёт полного ответа от каждого ревьюера. Проверьте терминал участника. |

На этапе **Решения** у каждого спорного замечания видны место в коде и аргументы участников. Выберите **Принять** или **Пропустить** для каждого пункта, затем нажмите **Продолжить**. Исполнитель получит согласованные и принятые вами замечания.

Режим, число раундов и настройки ролей сохраняются для следующего запуска. При повторном открытии **Оркестрации** в том же проекте поле **Задача** восстанавливает последнее введённое описание, в том числе после ошибки запуска.

Нужны установленные CLI выбранных агентов и их обычный вход. Если агент запрашивает вход или разрешение, откройте его терминал из списка **Агенты**. Навык [herdr-orchestration](mods/herdr-ru-en/skills/herdr-orchestration/SKILL.md) поставляется вместе с макетом.

В SSH-проекте с включённой галочкой **Разрешить SSH агентам** все роли запускаются локально. Исполнитель и помощники работают с выбранной папкой через SSH. В пространстве из раздела **Машины Herdr** роли запускаются на этой машине, где должны быть установлены Herdr Core (`hc`) и нужные CLI. [Herdr Core](https://github.com/herdrdev/herdr-core#install)

Herdr автоматически подбирает навык по роли. Можно назначить любой из доступных CLI.

- **Исполнитель** делает небольшие проверяемые изменения и исправляет подтверждённые дефекты. [Навык разработчика](mods/herdr-ru-en/skills/herdr-developer/SKILL.md) · [Incremental Implementation](https://github.com/addyosmani/agent-skills/blob/main/skills/incremental-implementation/SKILL.md)
- **Ревьюер** проверяет поведение и регрессии, приводит замечания с файлами, строками и условиями воспроизведения. [Навык ревьюера](mods/herdr-ru-en/skills/herdr-reviewer/SKILL.md) · [Google Engineering Practices](https://google.github.io/eng-practices/review/reviewer/looking-for.html)
- **Тестировщик** проверяет итоговые изменения и сообщает выполненные команды, результаты и причины пропуска. [Навык тестировщика](mods/herdr-ru-en/skills/herdr-tester/SKILL.md) · [Verification Before Completion](https://github.com/obra/superpowers/tree/main/skills/verification-before-completion)

## Установка в Windows

Для **Night Run** используйте текущие исходники и `.\install.ps1` по инструкции ниже. В опубликованную сборку 1.0.1 эта тема ещё не входила.

Для нового ноутбука с Windows 10/11 x64 скачайте [полный релиз 1.0.1](https://github.com/TheBestRodger/Herdr/releases/download/v1.0.1/Herdr-RU-EN-1.0.1-windows-x64.zip). Извлеките ZIP, запустите `Herdr-RU-EN-Setup.exe` и откройте **Herdr RU-EN** из меню **Пуск**. Установщик включает Herdr App 0.1.20, Core 0.1.23 и макет, использует отдельный профиль и работает без интернета и прав администратора. [Краткая инструкция](INSTALL-RU.txt)

### Добавить макет в уже установленный Herdr

1. Установите настольный [Herdr App](https://herdr.dev/) и откройте его хотя бы один раз. Обновлённый макет проверен в Herdr App 0.1.21.
2. Скачайте проект или клонируйте репозиторий. Откройте PowerShell в папке, где лежит этот README, и выполните `.\install.ps1`.
3. В Herdr нажмите `Ctrl+,`, откройте **Look** и выберите **Herdr RU/EN**. Сочетание `Ctrl+Shift+L` листает установленные макеты.

Исходники можно редактировать в папке проекта. После сохранения снова выполните `.\install.ps1`, чтобы Herdr подхватил изменения. Скрипт обновляет файлы макета и добавляет недостающие сочетания в `keys.json`. Существующие назначения сохраняются. Если файла ещё нет, в Windows сначала добавляются стандартные сочетания клавиш. Он находит профиль по `HERDR_APP_HOME`, затем по `XDG_CONFIG_HOME`, а по умолчанию использует `~/.config/herdr-app`.

Для ручной установки скопируйте папку `mods/herdr-ru-en/` в `mods/` профиля, файлы `layouts/herdr-ru-en.json` и `layouts/herdr-ru-en.png` в `layouts/`, а `themes/herdr-night-run.json` в `themes/`. Этот же способ подходит для macOS и Linux. Для возврата к обычному виду выберите **Herdr** в настройках макета.

### Яндекс Трекер в Codex для Windows

Herdr запускает локальный Codex. Подключение Трекера в `~/.codex/config.toml` действует и за пределами Herdr. Установите макет из текущих исходников, войдите через [Yandex Cloud CLI](https://yandex.cloud/ru/docs/cli/quickstart) командой `yc init --username=<рабочая почта>` и проверьте профиль командой `yc iam whoami --profile default`.

Добавьте в конфигурацию Codex следующий блок. Подставьте ID организации, полный путь к установленному скрипту и имя профиля `yc`. В отдельной сборке Herdr RU/EN папка профиля обычно называется `herdr-ru-en` вместо `herdr-app`.

```toml
[mcp_servers.tracker]
url = "https://mcp.tracker.yandex.net/mcp"
http_headers = { "X-Cloud-Org-ID" = "<organization-id>", Accept = "application/json, text/event-stream" }
http_headers_helper = 'powershell.exe -NoProfile -NonInteractive -File "C:\Users\<user>\.config\herdr-app\mods\herdr-ru-en\tracker-headers.ps1" -YcProfile default'
enabled_tools = ["get_issue", "search_issues", "list_comments", "get_comment", "get_issue_changelog", "list_issue_links", "get_attachment"]
```

Откройте новую вкладку Codex и попросите прочитать доступную задачу по ссылке. Включены только поиск и чтение. При подключении [Codex запрашивает заголовок](https://developers.openai.com/codex/config-reference/) у скрипта, который получает IAM-токен через `yc`. Не запускайте скрипт вручную и не записывайте его вывод в лог. При ошибке `401` откройте новую вкладку. Если `yc iam whoami --profile default` не проходит, повторите вход.

## English

**Night Run** marks agents that need input with an amber exclamation point, working agents with a blue spinner, and finished agents with a mint check. A ring means idle. **No status** means the client has yet to report. When three or more agents have different states, click a counter to cycle through matching agents. Dots beside each project represent its agents. **2/5** means two of five agents are working. The full-width status bar sits below **History** and **Settings**. **Limits** in the center opens all local quotas, balances and reset times. [See the light workspace](layouts/previews/workspace-light.png). Choose **Settings → Look → Light → paper** for a light workspace or **Dark → herdr-night-run** to return.

The layout uses Geist for controls and the bundled Cascadia Mono font for terminals and source code. You can adjust the text size in Herdr settings.

Under **Projects**, choose **Open folder** and select the directory containing your files. Click **Codex**, **AGY**, **DeepSeek** or **Claude** in the **Launch** menu. Each click opens a tab rooted in the selected project. Reopening the folder selects its existing tabs. **Files** follows the selected project. **Agents** shows its agent tabs, including tabs waiting for sign-in, and displays live status when the client reports it.

Click **Choose server** on the welcome screen or click the server icon under **Projects**, select an SSH host or enter `user@host`, and open the project folder. Select **Allow agent SSH access** in the **Launch** menu. New agent sessions run on your computer and use your SSH client to work in the selected remote folder. Herdr saves the choice for the space. For Codex, this option enables shell networking for the new session.

After a reboot, a saved tab may open a shell. Select **History → This project** or **All chats** at the bottom left, find the conversation and click **Resume**. It opens by ID in a new tab in its original folder without sending the task again. **Workspaces** switches to an open project or reopens its folder. Reopen SSH projects and enable **Allow agent SSH access** before resuming.

The chat list requires Node.js 22.15+ and reads local Codex, AGY, Claude Code and DeepSeek indexes on demand. The layout stores workspace names, paths, machine names and SSH project references in `shared.json`. Each client manages its own chat retention. Deleted chats, archived Codex sessions, terminal scrollback and running pipeline state are outside this list. On a separate Herdr machine, use `codex --no-daemon resume`, `claude --resume` or `/resume` inside AGY in that machine’s terminal.

Open **Context** beside **Files** and **Changes** and choose a CLI. **All files** lists `AGENTS.md`, `AGENTS.override.md` and `SKILL.md` from the project, parent folders, personal directories and Herdr. SSH projects distinguish **Server profile** from **This computer**. Search by path and use the file icon to preview an instruction.

Under **Development rules**, check **Engineering and self-review** or **Python checks** for this project. Click **☆** to use a rule by default for this CLI across projects. The checkbox shows the effective choice for this project and lets you override the default. Changing the star applies the new default here and preserves explicit choices in other projects. Herdr supplies these skills for ordinary launches and team roles without requiring a separate `AGENTS.md` on either machine.

For a project in `/srv/app` with rules in `/opt/team`, choose **Server folder…**, browse to `/opt/team` and click **Add search folder**. Check the files you want, then review **Selected**. You can also enter a single path such as `~/rules/AGENTS.md` and click **Add server file**. **Local file…** picks a workstation file. Local projects offer **Add folder…** and **Add file…**.

Search folders belong to the project and host. **Refresh** discovers new files. Removing a folder from search preserves checked files. Selections are per client, including its orchestration roles. Uncheck a file to exclude it from future launches. **Add to open chat** sends the selection to an idle agent. **In this tab** shows what Herdr handed to that session. The CLI may load additional instructions independently.

Herdr reads the selected files again at launch or send time. Large files are passed by path. For SSH projects, the local agent receives the server address and instructions to resolve skill resources relative to their remote source file. The working directory stays with the project.

In an open text file, click the **Find in file** magnifying glass or press `Ctrl+F` and type your query. Press `Enter` for the next match, `Shift+Enter` for the previous match, or `Esc` to close the find bar.

Use the magnifying glass in the **Files** tree or press `Ctrl+Alt+F` to search project contents. Use **Aa**, **ab**, or `.*` for case-sensitive, whole-word, or regex matches. Under **…**, include or exclude paths such as `*.{js,ts}` and `dist/`. Click a match, or use the arrow keys and `Enter`, to open the file at the selected text. **←** returns to the results. Search uses Git on the project machine and also works outside a repository.

**Claude** opens your usual Claude Code session. **DeepSeek** uses Claude Code with DeepSeek's Flash model and endpoint. On Windows the first DeepSeek tab accepts your API key through a masked prompt and protects it with Windows user encryption. Shift-click DeepSeek to replace it.

New **Codex** terminals default to **GPT-6.3 Astra** with `max` reasoning effort. **AGY** defaults to **Gemini 4 Neon** with `xhigh` effort. Use the gear beside either agent to change its settings. Astra also offers **Persistent** reasoning. **Load CLI models** imports visible GPT models and supported reasoning levels from the workstation's `~/.codex/models_cache.json`. Local and SSH projects offer this import. Access depends on the CLI and account where the model runs.

New **Codex** tabs, including orchestration roles, request the model’s maximum context window. GPT-6.3 Astra supports **872,000 tokens**. **Load CLI models** refreshes the limits from `max_context_window` in the cache. The Codex status line shows the percentage remaining and the window size. Run `/status` to see the number of tokens in use. Herdr passes these settings at launch and leaves your shared `config.toml` unchanged.

**Limits** requires Node.js. If Windows cannot find `node` when you open Herdr from a shortcut, the layout tries the default version from `fnm`. Open **Limits** and click **↻** to retry.

On Windows, start your local tunnel before opening **AGY**. Tabs and quota checks use the same launcher. By default, it sets the AGY process's HTTP and HTTPS proxy to `http://127.0.0.1:10809`, bypasses the proxy for `localhost,127.0.0.1,::1` and clears `AG_LS_PROXY`.

To customize these settings, copy `mods/herdr-ru-en/agy-proxy.json` to `agy-proxy.local.json` in the same folder of the installed profile. Set `url` to the proxy address, `noProxy` to the exceptions and optionally `launcher` to the path of your AGY launcher. Layout updates preserve this local file.

**Changes** shows the Git index and working tree separately. Click **+** to stage files and **−** to unstage them. **Total** counts lines relative to the last commit, including new text files. The staged and unstaged groups show their own totals. A partially staged file contributes only its final changes to the overall total. The bars compare added and deleted lines across files. Open a file to compare revisions, use the arrows to move between files in its group, and press `Esc` to return. You can collapse the graph to make room. On small screens the selected side panel can fill the work area. Click the tab to return.

### Agent orchestration

Drag the editor or live monitor by its title bar. Drag the right edge to change width, the bottom edge to change height, or the bottom-right corner to change both. Herdr remembers each window’s size separately. Double-click the corner to restore the default size.

Press **Ctrl+Alt+O** or choose **Launch → Orchestration**. In **Pipelines**, start from **Quick fix**, **New feature**, **PR consensus · Codex + Neon** or **Parallel review**. To reuse a custom team across projects, enter a name and choose **Save team**. This pins the selected roles, models, reasoning, permissions and review settings. Tasks and context files stay with their project. **Undo selection** restores the previous team while the form is open.

Choose 1–10 **Review rounds**. Use **↑**, **↓** and **×** to reorder or remove rounds. Click the model summary to configure a role. Each reviewer covers the full scope with optional extra attention to correctness, security, performance or test coverage. **Sequential** applies fixes between rounds. **Parallel** runs up to three reviewers at once and waits for all reviews before fixes. **Consensus** adds a vote and a discussion of disputed findings.

The default **Herdr · live** mode runs up to three agents at once through Core. Herdr opens a terminal for each role and validates each reply. Roles using the same client share its development rules and selected user and project instructions. In both modes Herdr assigns role skills automatically and skips copies in the extra files. Ask for a read-only review in the task to keep every strategy read-only through testing and follow-ups.

Select **Lead agent** to let the implementer coordinate the team through `hc` and follow the run in its terminal. For personal and project files assigned only to helpers, the lead receives just the paths and locations. Each helper reads its own files. On a connected Herdr machine the lead forwards the text of selected built-in rules because the layout files live on the workstation. Filesystem access still depends on the environment. The lead can use the [Node.js helper](mods/herdr-ru-en/review-consensus.cjs) to tally votes in local and SSH projects. On a connected Herdr machine or without Node, the lead counts votes itself.

**Launch plan** shows the team, context and installed CLI checks. Enter the task and choose **Run team** or press **Ctrl+Enter**. In SSH projects the clients run locally and work via SSH. Connected Herdr machines run all roles through their own Herdr Core.

### Following a live run

See sample screens for [review progress](layouts/previews/pipeline.png) and [resolving a disagreement](layouts/previews/consensus.png). Follow-ups require a client that signals readiness to Herdr Core.

The live window shows the phase, model, status and elapsed time for each role. When Core provides token usage for every active role, the footer shows the total. Otherwise **Estimated input tokens** approximates only the messages sent by Herdr. It cannot tell you the cost of the run.

- Use **↗** to open a terminal for sign-in or approvals. If a reply is incomplete or a step fails, inspect the terminal and choose **Retry** on that role.
- The monitor waits up to 30 minutes per turn, or 24 hours for a Codex role explicitly set to **Persistent**. After a timeout, **Retry** resumes watching the same terminal.
- A tester must report a pass for every required check. If a check is blocked, resolve the reported cause and choose **Retry**. Herdr checks that the new report includes all previously listed required checks.
- **Collapse** keeps a compact status bar. **Pause** holds new assignments while current work continues. **Resume** restarts scheduling. **Cancel** requests interruption of working agents and leaves existing edits in place.
- The monitor keeps run state in memory. It cannot resume a run after Herdr restarts. It creates no logs, reports or backups.

For **Consensus**, choose at least two reviewers and optionally enter the base and boundaries under **PR scope** for this run. Keep the code unchanged during review. Herdr merges identical findings and sends the same anonymized list to the original reviewers. Each reviewer must explain every vote. They reconsider disagreements once.

Unanimous `fix` items go to the implementer for verification. A unanimous `extra`, `out` or `reject` skips optional, unrelated or disproved findings respectively. For differing votes or any remaining `unsure`, read the reviewers' reasons in **Decisions**. Choose **Accept** or **Skip** for each item, then **Continue**.

The optional tester runs last. On failure, choose **Fix and retest → Continue** to request a repair and another check, or **Stop run → Continue** to cancel the run. If the retest fails, inspect the tester's terminal and use **Retry**.

### Installation and shortcuts

Select **EN** on the tab bar for the English workspace. In Windows, run `.\install.ps1` from the repository folder, then choose **Herdr RU/EN** in **Settings → Look**. For a manual install, copy the contents of `mods/`, `layouts/` and `themes/` into the corresponding folders in your Herdr App profile. Terminal copy works via `Ctrl+C` (copies when text is selected, otherwise passes through to the program), `Ctrl+Shift+C`, `Ctrl+Shift+A` (select all), `Ctrl+Shift+Y` (read-only selectable text view for TUI chats), the right-click context menu, and the copy/paste/text-view toolbar buttons in each pane header.

### Yandex Tracker in Codex on Windows

Install the current layout, sign in with `yc init --username=<work email>` and verify the account with `yc iam whoami --profile default`. Copy the [read-only Tracker configuration](#яндекс-трекер-в-codex-для-windows) into `~/.codex/config.toml`. Replace the organization ID, installed helper path and profile name. The setting applies to local Codex sessions both inside and outside Herdr. Open a new Codex tab and ask it to read an issue by URL. The helper supplies the IAM token to Codex. Never log its output. If a session returns `401`, check the profile, sign in again if needed and open a new tab.

## Публикация

Полный релиз Windows собирается командой `.\scripts\package-windows.ps1` из Git-ревизии `HEAD` в папку `releases`. Для сборки нужны Inno Setup 6.4.3, Git, Windows PowerShell, системные tar и curl. Через `-IsccPath` можно указать путь к `ISCC.exe`, через `-Revision` — тег или коммит. Параметр `-AssetDirectory` принимает папку с заранее скачанными `herdr-app-windows-x86_64.tar.gz` и `herdr-core-windows-x86_64.zip`. Сборщик сверяет SHA-256 обоих архивов с зафиксированными значениями. [Версии и контрольные суммы](scripts/windows/release.psd1)

В клоне репозитория запустите `node --test tests/workspace.test.mjs` для проверки панелей и операций Git (Node.js 22.15+). После коммита выполните `.\scripts\package-portable.ps1`, чтобы собрать оба portable-архива из `HEAD`. Параметр `-Revision` принимает тег или хеш коммита. Под обоими именами поставляется один комплект с поддержкой локальных и SSH-проектов.

Для галереи опубликуйте проект на GitHub вместе с `RECIPE.md` и `preview.png`, затем добавьте к репозиторию тему `herdr-layout`. [Галерея Herdr](https://herdr.dev/gallery/)

Макет основан на Herdr App 0.1.18 и распространяется по лицензии Apache 2.0. [Лицензия](LICENSE) · [Происхождение файлов](NOTICE)
