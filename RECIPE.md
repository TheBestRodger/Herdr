# Herdr RU/EN

A bilingual version of Herdr's standard workspace. A two-segment language control sits between the side-panel buttons and the window controls. Select Русский or English to translate the workspace in place. The selected language survives a restart. The first launch uses Russian.

![Night Run with a demonstration project, status counters and the Changes panel](layouts/herdr-ru-en.png)

## What you see

With no project open, the workspace offers a folder picker, server browser, terminal and history. The left sidebar lists saved projects. Once a project opens, it shows open projects and the selected project’s agents. The 46-pixel top row holds scrollable tabs, **Launch**, **Files**, **Changes**, **Context** and **RU / EN**. The bottom row spans the whole window below History and Settings. It shows the machine, available branch and active project agent count on the left, limits centered in the window, and commands on the right.

## How it behaves

- In **Night Run**, an amber exclamation point marks a request for input, a blue spinner marks work, a mint check marks completion and a ring marks an idle agent. A launcher waiting to report is distinct from an idle agent. The status overview appears for three or more agents in different states if there is room. Each count cycles through matching agents, including unreported tabs. Every project shows one dot per agent up to four, an overflow count and the working-to-total ratio when space permits.
- The **Limits** control opens all services, balances and reset times. Each gauge compares the remaining allowance with the time remaining before reset. Narrow windows prioritize the lowest percentage. Missing data stays in the detailed view.
- **Projects → Open folder** opens the local system picker. A new folder creates a named Herdr space. Selecting an open folder returns to its tabs. Old unnamed home spaces keep their terminals and display numbered home-session labels.
- **Projects → Choose server** lists SSH hosts and connected Herdr machines. Selecting one opens a folder browser at its home directory. Enter an absolute path or browse subfolders, then choose **Open folder**. Reopening the same host and folder returns to its tabs. Select **Allow agent SSH access** in the **Launch** menu of an SSH project to start new agents on your workstation with the server and folder in context. Agents use SSH for project operations.
- **Context → Development rules** offers built-in engineering and Python checks for each CLI. The star sets a default across projects. The checkbox shows and changes the effective choice for this project. The rules work in ordinary and team sessions without separate project files.
- **Context → Server folder…** reuses the folder browser to find external `AGENTS.md`, `AGENTS.override.md` and `SKILL.md` files. Search folders belong to a host and project. Check files separately for each client. **Selected** shows the next launch selection. **In this tab** lists files handed to the current session by Herdr.
- The **Launch** menu opens agents on the current machine, including Codex, AGY, DeepSeek or Claude in a new tab at the project's root. If a folder has yet to be selected, clicking an agent opens the picker. Cancelling leaves the current tabs in place. Files, Changes and subsequent agent launches follow the selected project when a shell changes directory.
- DeepSeek runs Claude Code with DeepSeek Flash and DeepSeek's Anthropic-compatible endpoint. Windows asks for a key in the terminal and saves it with user-scoped DPAPI. Shift-clicking the button opens the replacement prompt. Unix accepts an environment key or prompts with echo off for that session. Connected Herdr machines resolve their own DeepSeek program.

- Click either language to update the visible layout, including an open Files or Changes panel. The same file and terminal stay selected. The commit editor keeps its draft while the placeholder changes language.
- Panels use icons as space gets tight and share one menu at the smallest sizes. If the editor and side panel cannot both fit, selecting a tab brings the work area back. The layout retains the user's split ratio. History and Settings are available on both the expanded sidebar and its rail.
- **Files** offers previews, search and a full editor tab. The pane header shows the file path. Find, wrap, reload and save share the editor footer. Local files support conditional writes. Remote files are read-only.
- Each terminal pane header includes toolbar buttons to copy selected text (highlighting an accented **Copy** pill whenever a selection is active), paste, and open a read-only **Copy text** dialog (`Ctrl+Shift+Y`) for unobstructed drag-selection in mouse-capturing TUI chats. The terminal right-click menu exposes **Copy**, **Paste**, **Select all** and **Copy text view…** above pane actions. `install.ps1` merges `mods/herdr-ru-en/keys.json` into `keys.json` so `Ctrl+C` copies when text is selected (passing through when nothing is selected) alongside `Ctrl+Shift+C`, `Ctrl+Shift+A`, `Ctrl+Shift+Y` and their Russian keyboard-layout equivalents.
- The Launch menu opens terminals, agents and project folders. Worktree actions appear for confirmed Git checkouts on the local or connected Core machine. In Changes, use `+` and `−` to stage and unstage files. Click a file to preview the diff for its group. The top branch selector switches the working branch. The selector in the collapsible commit graph browses local and remote branch history independently. Signed file counts and linear bars share a scale across visible files. The summary compares the final worktree with HEAD and includes untracked text. Each group also shows its own line counts. A missing count marks the summary as partial. The diff view has previous and next buttons within the selected group.
- **Pull** is highlighted when the upstream branch has incoming commits. Once all local changes are committed, **Push** sends outgoing commits from the checked-out branch to its upstream. Use **Publish branch** for the first push of a branch without an upstream.

## Built from

`layouts/herdr-ru-en.json` follows Herdr App 0.1.18's `main` layout. Its block IDs retain the standard tab, sidebar, pane and panel behavior. Blocks use `herdr-ru-en` with a `part` prop. The mod's `main.js` dispatches each instance to its own panel. The root's `terminal_menu` routes terminal context menus to the same mod.

`language.js` contains the dictionary and plural forms. The switch stores the choice under `herdr-customs.ru-en.language` using Herdr's shared state. Mounted panels read that state while drawing. Program names, paths, branch names and terminal output come directly from Herdr. The layout selects `themes/herdr-night-run.json`. Herdr supplies the Geist interface font and the agent icons.

The adapted standard panels use Herdr's file and folder watchers, agent discovery, shell commands for directory listings, Git for status and diffs, and herdr-core for machine and terminal actions. Commit saves the Git index with the entered message. Unstaged edits stay in the working tree for a later commit.

## Compatibility

`projects.js` resolves the selected folder and reuses an open local space by its path. `launchers.js` opens Codex with `--no-daemon`, AGY with `agy`, and Claude with `claude`. On Windows, `start-agent.ps1` uses the proxy in `agy-proxy.local.json` for local AGY sessions and quota checks. Without this file, it uses `127.0.0.1:10809` if a listener is present and otherwise inherits Herdr’s network settings. The workstation supplies these three clients. The DeepSeek launcher and model settings ship alongside them under `mods/herdr-ru-en/` and use a separate Claude Code configuration.

The layout was originally cloned from Herdr App 0.1.18. The current UI was exercised on Windows with Herdr App 0.1.21. The command palette, search picker, global Settings and system dialogs belong to the host app. New upstream panel behavior can be incorporated by updating the corresponding source file identified in its header.

## Done when

1. On a fresh install, RU is selected. **Файлы** opens the file tree.
2. With the panel open, select EN. The button and panel heading both read **Files**. Select RU and both return to **Файлы**.
3. Open Changes. Its heading, empty state and commit controls follow the same language choice. File contents and typed commit text survive a switch.
4. Switch away from the layout and back. The selected language is restored. The previous layout is also selectable in Settings.
5. Each named launcher opens a matching tab. A first Windows DeepSeek launch with no configured key displays a masked prompt. A later launch with a saved key goes directly to the client.
6. Open two different project folders with the same final directory name. Switch between them and reopen each one through the picker. Each project keeps its own tabs, file tree and agent list. Opening an agent after changing directory inside a shell still starts it at the project root.
7. In an SSH project, add a sibling search folder in **Context** and check an instruction for Codex. Switch to Claude and verify that the folder is available and the instruction is unchecked. Start Codex. Verify that **In this tab** lists the selected instruction and that the working project has stayed the same.
8. Switch from **herdr-night-run** to **paper**. The agent list and navigation remain usable in both appearances. Confirm that the color scheme changes in an untouched editor. An edited document keeps its original syntax colors until reload to protect the undo stack.
9. With no project open, try **Open folder** and cancel. Use a saved project to return to work. At a narrow width, open **Changes**, inspect a file, move between files and press Escape to return. Check that the right edge stays visible.
