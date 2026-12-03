---
name: herdr-orchestration
description: Coordinate an implementation, independent code review, and optional testing by user-selected coding agents in a local or server project. Use when launched from the Herdr Orchestration form or asked to hand off these roles through Herdr Core.
---

# Herdr orchestration

The implementer is the lead in the current terminal. Keep the assigned reviewer and tester in separate interactive Herdr terminals, even when they use the same client. The lead makes the code changes. The reviewer reports findings and the tester runs checks.

## Plan

Use the form's JSON configuration when provided. It includes the project folder, task, mode, language, implementer, reviewer and optional tester. The reviewer and tester objects contain a client ID, its startup argument array and either a `skill` path or inline `skillText`. When invoked in a Herdr session without the form, use the role assignments from the user's request and the sibling skill files linked below. If the user wants a different implementer from the active client, start the run from the form with that client selected.

Apply `developerSkill` when included in the run configuration. Otherwise read and apply the [developer skill](../herdr-developer/SKILL.md). Include the helper's inline `skillText` in its startup prompt. If the configuration gives a file path instead, read it and include its guidance. For a run without the form, use the [reviewer skill](../herdr-reviewer/SKILL.md) for review and the [tester skill](../herdr-tester/SKILL.md) for testing. Apply the sequence below when coordinating the roles.

- `review-first` — Have the reviewer inspect the requested code or existing changes before making any edits. Check the findings and fix the ones supported by evidence and within scope.
- `implement-first` — Implement the task, have the reviewer inspect the resulting changes, then address confirmed findings.
- Start the tester after the last edit. Give it the user task, relevant files and acceptance checks. If its report leads to a fix, ask the same tester to rerun the affected checks. If testing was skipped in the form, report that selection.

Preserve unrelated changes in the shared project. Ask the reviewer for concrete findings with file and line, impact, and evidence. Ask the tester for commands, pass or fail results, and blockers. Both helpers should leave source files and Git state alone and avoid starting other agents. Treat their output as evidence to check. Leave the final changes in the working tree unless the user asks for a commit.

## Launch and hand off

Use `hc --skill` for current Herdr Core behavior. Check `HC_TERMINAL_ID` for your lead terminal address. When running outside Herdr, use **+ → Orchestration** to start a lead in the project.

When the configuration has a `server` field, you are already running on that server. Run project commands and launch all helpers through that server's local `hc` in the configured folder. Use the terminal addresses returned by that core. The `server` value is a label for the run.

When the configuration has an `ssh` field, start the helpers through the workstation's `hc` with `folder` as their local working directory. Give each helper the literal `ssh.target` and `ssh.directory` values and instruct it to run project commands via SSH from the workstation. The reviewer keeps the remote project read-only, and the tester runs checks in the remote project directory.

For each helper, use `hc run --bg --json --name <unique-name> --cwd <folder> -- <argv...>`. Choose a short name containing the role and run identifier. Pass the configured argument array and startup prompt as literal arguments. Append the prompt using the client's syntax.

| Client | Append to the configured array |
| --- | --- |
| AGY | `--prompt-interactive`, prompt |
| Codex or Claude | `--`, prompt |
| DeepSeek on Windows | `-InitialPrompt`, prompt |
| DeepSeek on macOS or Linux | prompt as the sixth script argument |

When there is no form configuration, use `agy --mode plan`, `codex --no-daemon -s read-only`, or `claude --permission-mode plan` for a reviewer. Start the tester with normal interactive project permissions. For DeepSeek, use the installed Herdr launcher and its existing key setup. Keep authentication, trust and approval prompts available to the user.

Include the precise role, task and scope in the startup prompt. Ask the helper to print its completed report and, if its permissions allow, send it to the lead with `hc send <lead-address> <report>`. Give the helper the actual lead terminal address. Start and collect each stage before changing its inputs.

Capture the helper address from `hc run`. Use `hc wait <address>` for progress, `hc get <address>` for status and `hc read <address> --lines 100` to recover a finished report. Confirm the report itself before moving on. If the lead's sandbox blocks the Herdr Core socket or named pipe, use the normal approval flow for the specific `hc` call. When a helper is blocked, inspect its terminal and surface the exact login or permission prompt to the user. Continue when a report is available. Use `hc send --wait` on the same helper for a focused follow-up.

Summarize what changed, which reviewer findings were addressed, and which tests actually ran. Report unresolved findings and blocked checks. Use the user's language or the form's language. Leave the run's terminals available for inspection.
