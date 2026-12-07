# Herdr RU/EN

Двуязычный макет для настольного Herdr. При первом запуске выбран русский язык.

## Изменения макета

- Меняй расположение панелей в `layouts/herdr-ru-en.json`, а их поведение — в `mods/herdr-ru-en/`.
- При добавлении панели используй одно имя для `props.part` в макете и ключа в `panels` в `mods/herdr-ru-en/main.js`.
- Для статических подписей передавай английский текст в `tr()` и добавляй русский перевод в `mods/herdr-ru-en/language.js`.
- Имена проектов, пути и вывод терминала показывай в исходном виде на обоих языках.

## Проверка и сборка

- Запускай тесты из корня репозитория командой `node --test tests/workspace.test.mjs` (Node.js 22.15+ и Git).
- В тестах API модулей `herdr`, `gpui-kit` и `gpui-base` подменяет `tests/host.mjs`.
- Для ручной проверки в Windows выполни `.\install.ps1`, выбери **Herdr RU/EN** в **Settings → Look** и проверь переключение RU/EN.
- Portable-архивы собирает `.\scripts\package-portable.ps1`, полный релиз Windows — `.\scripts\package-windows.ps1`.
  Оба скрипта по умолчанию берут файлы из коммита `HEAD`. Другой коммит или тег можно указать через `-Revision`.
