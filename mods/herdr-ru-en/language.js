import { shared, setShared } from "herdr";

const key = "herdr-customs.ru-en.language";

export function language() {
  return shared(key) === "en" ? "en" : "ru";
}

export function selectLanguage(code) {
  if ((code === "ru" || code === "en") && language() !== code) setShared(key, code);
}

export function tr(english) {
  return language() === "ru" && Object.hasOwn(russian, english) ? russian[english] : english;
}

export function counted(n, one, many, singular, paucal, plural) {
  if (language() === "en") return `${n} ${n === 1 ? one : many}`;
  const last = n % 10, lastTwo = n % 100;
  let form = plural;
  if (lastTwo < 11 || lastTwo > 14) {
    if (last === 1) form = singular;
    else if (last >= 2 && last <= 4) form = paucal;
  }
  return `${n} ${form}`;
}

const russian = {
  "Launch": "Запустить",
  "Open in a new tab": "Открыть в новой вкладке",
  "Open DeepSeek. Shift-click to replace the API key.": "Открыть DeepSeek. Shift + щелчок — заменить ключ API.",
  "Configure a DeepSeek launcher on this remote machine.": "Настройте программу DeepSeek на этой удалённой машине.",
  "Could not check the remote agents.": "Не удалось получить список агентов удалённой машины.",
  "Files": "Файлы",
  "Changes": "Изменения",
  "Spaces": "Пространства",
  "Agents": "Агенты",
  "Settings": "Настройки",
  "Add machine": "Добавить машину",
  "This computer": "Этот компьютер",
  "commands": "команды",
  "Terminal": "Терминал",
  "shell": "оболочка",
  "Needs you": "Нужно внимание",
  "Done": "Завершено",
  "Working": "В работе",
  "Idle": "Ожидание",
  "Pinned": "Закреплённые",
  "Sort agents": "Сортировка агентов",
  "Priority": "По приоритету",
  "Grouped by space": "По пространствам",
  "Unpin": "Открепить",
  "Pin to the top": "Закрепить вверху",
  "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.": "Здесь появятся агенты, когда сообщат о своём состоянии. Старые версии и агенты внутри tmux могут его не передавать.",
  "Loading…": "Загрузка…",
  "connected": "подключено",
  "asleep": "спящий режим",
  "offline": "вне сети",
  "connecting": "подключение",
  "needs login": "требуется вход",
  "rebuilt ·": "машина заменена ·",
  "Connect": "Подключиться",
  "Connecting…": "Подключение…",
  "Couldn't connect.": "Не удалось подключиться.",
  "needs a login: run": "Для входа выполните команду",
  "Agents stop when you disconnect. Click for the fix.": "При отключении агенты остановятся. Нажмите, чтобы узнать, как это исправить.",
  "This machine was rebuilt or replaced. Click to connect to the new one.": "Машина была переустановлена или заменена. Нажмите, чтобы подключиться заново.",
  "New space there": "Создать пространство",
  "Copy": "Копировать",
  "Copied": "Скопировано",
  "Loading files…": "Загрузка файлов…",
  "Loading file…": "Загрузка файла…",
  "No folder": "Папка не выбрана",
  "No files": "Папка пуста",
  "Cannot list this folder": "Не удалось прочитать папку",
  "This file is no longer available": "Файл больше недоступен",
  "Binary file · no text preview": "Двоичный файл · просмотр текста недоступен",
  "Cannot preview this file (binary, too large, or unreadable)": "Не удалось открыть файл. Возможно, он двоичный, слишком большой или недоступен для чтения.",
  "File list limited to 500 entries per folder and 5,000 total": "Показано до 500 элементов в каждой папке и до 5 000 всего",
  "Loading changes…": "Загрузка изменений…",
  "Not a git repository": "В этой папке нет репозитория Git",
  "No uncommitted changes": "Все изменения сохранены в Git",
  "Showing the first 1,000 changed files": "Показаны первые 1 000 изменённых файлов",
  "Select a file to view its changes": "Выберите файл для просмотра изменений",
  "Commit message": "Сообщение коммита",
  "Committing…": "Создание коммита…",
  "Commit": "Создать коммит",
  "Commit failed": "Не удалось создать коммит",
  "Cannot preview this diff (too large or unreadable)": "Не удалось показать изменения. Возможно, данные слишком велики или недоступны для чтения.",
  "Binary file · no text diff": "Двоичный файл · сравнение текста недоступно",
  "Binary file changed": "Двоичный файл изменён",
  "No text diff available": "Текстовых изменений нет",
  "Start an agent": "Запустить агента",
  "not installed": "не установлен",
  "Could not check installed agents": "Не удалось получить список агентов",
  "Checking installed agents…": "Поиск установленных агентов…",
  "New space": "Новое пространство",
  "New worktree…": "Создать рабочее дерево…",
  "Open worktree…": "Открыть рабочее дерево…",
  "Rename": "Переименовать",
  "Split right": "Разделить вправо",
  "Split down": "Разделить вниз",
  "Zoom": "Развернуть или свернуть",
  "Use Herdr right-click menu": "Открывать меню Herdr правой кнопкой",
  "Send right-clicks to pane": "Передавать правый клик в панель",
  "Close pane": "Закрыть панель",
  "New tab": "Новая вкладка",
  "Close": "Закрыть",
  "New worktree": "Создать рабочее дерево",
  "Open worktree": "Открыть рабочее дерево",
  "Remove worktree": "Удалить рабочее дерево",
  "Keybinds": "Сочетания клавиш",
  "Theme: graphite": "Тема «Graphite»",
  "Theme: ink": "Тема «Ink»",
  "Theme: moss": "Тема «Moss»",
  "Theme: atom one dark": "Тема «Atom One Dark»"
};
