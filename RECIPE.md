# Herdr RU/EN

A bilingual version of Herdr's standard workspace. A two-segment language control sits between the side-panel buttons and the window controls. Select Русский or English to translate the workspace in place. The selected language survives a restart. The first launch uses Russian.

![Herdr toolbar in both languages and the three agent launchers](preview.png)

## What you see

The sidebar lists spaces and agents, with settings and machines at the bottom. The 42-pixel tab bar holds the scrollable tab list, the plus button, Files, Changes and the two language choices. The selected segment uses the theme's solid background and foreground. The main area shows the active tab and its panes. Files and Changes share a collapsible panel on the right. The status bar shows the machine, branch, agent count and command shortcut.

## How it behaves

- The 36-pixel row below the tabs launches Codex, AGY and DeepSeek by name in a new tab in the current directory. Each launch is user initiated.
- DeepSeek runs Claude Code with DeepSeek Flash and DeepSeek's Anthropic-compatible endpoint. Windows asks for a key in the terminal and saves it with user-scoped DPAPI. Shift-clicking the button opens the replacement prompt. Unix accepts an environment key or prompts with echo off for that session. Remote spaces resolve their own DeepSeek program.

- Click either language to update the visible layout, including an open Files or Changes panel. The same file and terminal stay selected. The commit editor keeps its draft while the placeholder changes language.
- Below 530 logical pixels of space in the tab bar, the side-panel buttons use icons with localized tooltips. The language choices remain visible.
- Working agents show a spinner, blocked agents draw attention, completed agents have a dot and idle agents have a ring. Sort and pin controls keep their normal behavior. Tabs and spaces keep their normal selection, dragging and context menus.
- The plus menu opens terminals, agents, spaces and worktrees. Files supports browsing and a read-only preview. Changes supports Git diffs and an explicit commit action.

## Built from

`layouts/herdr-ru-en.json` follows Herdr App 0.1.18's `main` layout. Its block IDs retain the standard tab, sidebar, pane and panel behavior. Blocks use `herdr-ru-en` with a `part` prop. The mod's `main.js` dispatches each instance to its own panel. The root's `terminal_menu` routes terminal context menus to the same mod.

`language.js` contains the dictionary and plural forms. The switch stores the choice under `herdr-customs.ru-en.language` using Herdr's shared state. Mounted panels read that state while drawing. Program names, paths, branch names and terminal output come directly from Herdr. Icons and colors come from the installed app and its theme.

The adapted standard panels use Herdr's file and folder watchers, agent discovery, shell commands for directory listings, Git for status and diffs, and herdr-core for machine and terminal actions. Committing uses the standard Changes behavior of staging all changes in the active repository and committing with the entered message.

## Compatibility

The launcher is implemented in `launchers.js`; the DeepSeek commands, model settings and credential prompt ship beside it under `mods/herdr-ru-en/`. Codex starts with `--no-daemon`, AGY starts with `agy`, and the DeepSeek client uses a dedicated per-user configuration directory. The workstation supplies the three clients.

Use Herdr App 0.1.18 as the reference. The command palette, search picker, global Settings and system dialogs belong to the host app. New upstream panel behavior can be incorporated by updating the corresponding source file identified in its header.

## Done when

1. On a fresh install, RU is selected. **Файлы** opens the file tree.
2. With the panel open, select EN. The button and panel heading both read **Files**. Select RU and both return to **Файлы**.
3. Open Changes. Its heading, empty state and commit controls follow the same language choice. File contents and typed commit text survive a switch.
4. Switch away from the layout and back. The selected language is restored. The previous layout is also selectable in Settings.
5. Each named launcher opens a matching tab. A first Windows DeepSeek launch with no configured key displays a masked prompt. A later launch with a saved key goes directly to the client.
