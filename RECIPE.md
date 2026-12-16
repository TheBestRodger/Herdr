# Herdr RU/EN

A bilingual version of Herdr's standard workspace. A two-segment language control sits between the side-panel buttons and the window controls. Select Русский or English to translate the workspace in place. The selected language survives a restart. The first launch uses Russian.

![Night Run with a demonstration project, status counters and the Changes panel](preview.png)

## What you see

The sidebar lists projects by folder and agent sessions in the selected project, with settings and machines at the bottom. Each named launcher tab is visible while waiting for authentication. When its client reports status, the same tab appears in the live agent list. The 42-pixel tab bar holds the scrollable tab list, the plus button, Files, Changes, Context and the two language choices. The main area shows the active tab and its panes. Files, Changes and Context share a collapsible panel on the right. The status bar shows the machine, branch, project agent count and command shortcut.

## How it behaves

- **Night Run** adds status counters to the expanded sidebar. Select a nonzero counter to cycle through working, waiting or finished agents in the current project. The route illustration uses free space below short project lists. The counters and route hide in compact layouts or with other themes.
- **Voice** plays short, locally stored Russian announcements. **Summary** compares file metadata and Git status before and after a Codex turn. **Alerts** announces completion or a request for input. **Off** keeps only manual playback. The waveform in **Changes** summarizes a complete list of working or committed files. The [voice tour](preview-ru.mp3) includes an example.
- **Projects → Open folder** opens the local system picker. A new folder creates a named Herdr space. Selecting an open folder returns to its tabs. Old unnamed home spaces keep their terminals and display numbered home-session labels.
- **Projects → Server** lists SSH hosts and connected Herdr machines. Selecting one opens a folder browser at its home directory. Enter an absolute path or browse subfolders, then choose **Open folder**. Reopening the same host and folder returns to its tabs. Select **Allow agent SSH access** in an SSH project to start new agents on your workstation with the server and folder in context. Agents use SSH for project operations.
- **Context → Development rules** offers built-in engineering and Python checks for each CLI. The star sets a default across projects. The checkbox shows and changes the effective choice for this project. The rules work in ordinary and team sessions without separate project files.
- **Context → Server folder…** reuses the folder browser to find external `AGENTS.md`, `AGENTS.override.md` and `SKILL.md` files. Search folders belong to a host and project. Check files separately for each client. **Selected** shows the next launch selection. **In this tab** lists files handed to the current session by Herdr.
- The 36-pixel **Add agent** row opens Codex, AGY, DeepSeek or Claude in a new tab at the project's root. If a folder has yet to be selected, clicking an agent opens the picker. Cancelling leaves the current tabs in place. Files, Changes and subsequent agent launches follow the selected project when a shell changes directory.
- DeepSeek runs Claude Code with DeepSeek Flash and DeepSeek's Anthropic-compatible endpoint. Windows asks for a key in the terminal and saves it with user-scoped DPAPI. Shift-clicking the button opens the replacement prompt. Unix accepts an environment key or prompts with echo off for that session. Connected Herdr machines resolve their own DeepSeek program.

- Click either language to update the visible layout, including an open Files or Changes panel. The same file and terminal stay selected. The commit editor keeps its draft while the placeholder changes language.
- Below 530 logical pixels of space in the tab bar, the side-panel buttons use icons with localized tooltips. The language choices remain visible.
- Working agents show a spinner, blocked agents draw attention, completed agents have a dot and idle agents have a ring. Sort and pin controls keep their normal behavior. Tabs and spaces keep their normal selection, dragging and context menus.
- Each terminal pane header includes toolbar buttons to copy selected text (highlighting an accented **Copy** pill whenever a selection is active), paste, and open a read-only **Copy text** dialog (`Ctrl+Shift+Y`) for unobstructed drag-selection in mouse-capturing TUI chats. The terminal right-click menu exposes **Copy**, **Paste**, **Select all** and **Copy text view…** above pane actions. `install.ps1` merges `mods/herdr-ru-en/keys.json` into `keys.json` so `Ctrl+C` copies when text is selected (passing through when nothing is selected) alongside `Ctrl+Shift+C`, `Ctrl+Shift+A`, `Ctrl+Shift+Y` and their Russian keyboard-layout equivalents.
- The plus menu opens terminals, agents, spaces and worktrees. Files supports browsing and a read-only preview. In Changes, use `+` and `−` to stage and unstage files. Click a file to preview the diff for its group. The top branch selector switches the working branch. The selector in the commit graph browses local and remote branch history independently.
- Below the graph selector, **Pull** is highlighted when the upstream branch has incoming commits. Once all local changes are committed, **Push** sends outgoing commits from the checked-out branch to its upstream. Use **Publish branch** for the first push of a branch without an upstream.

## Built from

`layouts/herdr-ru-en.json` follows Herdr App 0.1.18's `main` layout. Its block IDs retain the standard tab, sidebar, pane and panel behavior. Blocks use `herdr-ru-en` with a `part` prop. The mod's `main.js` dispatches each instance to its own panel. The root's `terminal_menu` routes terminal context menus to the same mod.

`language.js` contains the dictionary and plural forms. The switch stores the choice under `herdr-customs.ru-en.language` using Herdr's shared state. Mounted panels read that state while drawing. Program names, paths, branch names and terminal output come directly from Herdr. The layout selects `themes/herdr-night-run.json`. Herdr supplies the agent icons.

`voice.js` watches Codex status changes in the status bar and stores the mode under `herdr-customs.ru-en.voice`. Only automatic summaries use the local Node.js helper `voice-state.cjs`. They skip remote projects, branch switches and snapshots over 2,000 paths. Other edits to the same working tree during the turn can affect the result. Playback uses Herdr's `playSound` and respects the master sound setting.

The adapted standard panels use Herdr's file and folder watchers, agent discovery, shell commands for directory listings, Git for status and diffs, and herdr-core for machine and terminal actions. Commit saves the Git index with the entered message. Unstaged edits stay in the working tree for a later commit.

## Compatibility

`projects.js` resolves the selected folder and reuses an open local space by its path. `launchers.js` opens Codex with `--no-daemon`, AGY with `agy`, and Claude with `claude`. The workstation supplies these three clients. The DeepSeek launcher and model settings ship alongside them under `mods/herdr-ru-en/` and use a separate Claude Code configuration.

Use Herdr App 0.1.18 as the reference. The command palette, search picker, global Settings and system dialogs belong to the host app. New upstream panel behavior can be incorporated by updating the corresponding source file identified in its header.

## Done when

1. On a fresh install, RU is selected. **Файлы** opens the file tree.
2. With the panel open, select EN. The button and panel heading both read **Files**. Select RU and both return to **Файлы**.
3. Open Changes. Its heading, empty state and commit controls follow the same language choice. File contents and typed commit text survive a switch.
4. Switch away from the layout and back. The selected language is restored. The previous layout is also selectable in Settings.
5. Each named launcher opens a matching tab. A first Windows DeepSeek launch with no configured key displays a masked prompt. A later launch with a saved key goes directly to the client.
6. Open two different project folders with the same final directory name. Switch between them and reopen each one through the picker. Each project keeps its own tabs, file tree and agent list. Opening an agent after changing directory inside a shell still starts it at the project root.
7. In an SSH project, add a sibling search folder in **Context** and check an instruction for Codex. Switch to Claude and verify that the folder is available and the instruction is unchecked. Start Codex. Verify that **In this tab** lists the selected instruction and that the working project has stayed the same.
8. Select **Voice → Play sample**, then **Summary**. Edit a source file and a test in one local Codex turn. A single Russian phrase should mention both. With **Off** selected, use the waveform in **Changes** to hear a summary on demand.
9. Select **paper** in light appearance. The counters disappear and the voice menu stays available. Return to **herdr-night-run** in dark appearance to restore the counters.
