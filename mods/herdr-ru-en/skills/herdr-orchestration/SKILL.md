---
name: herdr-orchestration
description: Coordinate an implementation, independent code review, and optional testing by user-selected coding agents in a local or server project. Use when launched from the Herdr Orchestration form or asked to hand off these roles through Herdr Core.
---

# Herdr orchestration

The implementer is the lead in the current terminal. Start a separate interactive Herdr terminal for each review round that runs and for the optional tester, even when they use the same client. The lead makes the code changes.

## Plan

Use the form's project folder, task, mode, language and role assignments. Round 1 uses `reviewer`. Subsequent rounds use `additionalReviewers` in array order. Each entry supplies its `round`, client `id` and `argv`. All reviewers use the `skill` path or inline `skillText` from `reviewer`. The optional `tester` supplies its own arguments and skill.

When the form supplies `context`, look up the implementer's client ID in `context.byAgent`. Its numbers are zero-based indexes into `context.files`, in the user's selected order. Apply those files alongside the developer skill. For each reviewer or tester, include the entries for that helper's own client ID in its startup message, with their original paths and locations. A missing client entry means the user selected no extra files for it. Apply each entry's supplied `text`, or read the complete file at its literal `path` on the indicated machine. Use the source directory to resolve relative references.

When the plan includes `deepSeekArgvPrefix`, prepend that array to each DeepSeek helper's `argv` to obtain its complete command, including for the tester. Preserve each element as a literal argument. All other `argv` arrays are complete.

`reviewRounds` counts the configured stages, including any later skipped. Keep their original numbers in progress reports. For older plans, infer missing round numbers from their position starting at 1. Without the form, use the roles and round count in the user's request, defaulting to one round. If the user wants a different implementer from the active client, start the run from the form with that client selected.

Apply `developerSkill` when included in the run configuration. Otherwise read and apply the [developer skill](../herdr-developer/SKILL.md). Include the helper's inline `skillText` in its startup prompt. If the configuration gives a file path instead, read it and include its guidance. For a run without the form, use the [reviewer skill](../herdr-reviewer/SKILL.md) for review and the [tester skill](../herdr-tester/SKILL.md) for testing. Apply the sequence below when coordinating the roles.

- In `review-first` mode, start round 1 on the requested code before making any edits. In `implement-first` mode, implement the task once before starting round 1.
- Consider rounds in order. Give each reviewer the round number and total, the original scope, comparison base and current working tree. Let them review the full scope independently. Once they report, send any earlier findings and fixes that need verification as a follow-up in the same round.
- Wait for a complete report, verify its findings and fix confirmed issues within scope. When a completed review has no confirmed findings and its inputs are unchanged, remember its client ID and complete argument array. A blocked or incomplete review cannot establish a clean result.
- Before starting a later round, skip it only if that exact ID and argument array already yielded a clean report on the current code. Compare arguments element by element. Run other configurations in their scheduled order. Clear prior clean results after any change to the reviewed code, base or scope. If the state is uncertain, run the round.
- Start the optional tester after every round has run or been skipped and all resulting fixes are in place. Give it the user task, relevant files and acceptance checks. If its report leads to a fix, ask the same tester to rerun the affected checks. If testing was skipped in the form, report that selection.

Preserve unrelated changes in the shared project. Ask the reviewer for concrete findings with file and line, impact, and evidence. Ask the tester for commands, pass or fail results, and blockers. Both helpers should leave source files and Git state alone and avoid starting other agents. Treat their output as evidence to check. Leave the final changes in the working tree unless the user asks for a commit.

## Launch and hand off

Use `hc --skill` for current Herdr Core behavior. Check `HC_TERMINAL_ID` for your lead terminal address. When running outside Herdr, use **+ → Orchestration** to start a lead in the project.

When the configuration has a `server` field, you are already running on that server. Run project commands and launch all helpers through that server's local `hc` in the configured folder. Use the terminal addresses returned by that core. The `server` value is a label for the run.

When the configuration has an `ssh` field, start the helpers through the workstation's `hc` with `folder` as their local working directory. Give each helper the literal `ssh.target` and `ssh.directory` values and instruct it to run project commands via SSH from the workstation. The reviewer keeps the remote project read-only, and the tester runs checks in the remote project directory.

For each helper, use `hc run --bg --json --name <unique-name> --cwd <folder> -- <argv...>`. Include the role and run identifier in the name, plus the round number for reviewers. Pass the configured argument array and startup prompt as literal arguments. Append the prompt using the client's syntax.

| Client | Append to the configured array |
| --- | --- |
| AGY | `--prompt-interactive`, prompt |
| Codex or Claude | `--`, prompt |
| Herdr DeepSeek PowerShell script | `-InitialPrompt`, prompt |
| Herdr DeepSeek Bash script | prompt as the sixth script argument |
| Native DeepSeek launcher | `--`, prompt |

When there is no form configuration, use `agy --mode plan`, `codex --no-daemon -s read-only`, or `claude --permission-mode plan` for a reviewer. Start the tester with normal interactive project permissions. For DeepSeek, use the installed Herdr launcher and its existing key setup. Keep authentication, trust and approval prompts available to the user.

Include the precise role, task and scope in the startup prompt. Ask the helper to print its completed report and, if its permissions allow, send it to the lead with `hc send <lead-address> <report>`. Give the helper the actual lead terminal address. Start and collect each stage before changing its inputs.

When the form supplies `contextRun`, start each helper prompt with its Herdr receipt. Use the literal value followed by `.review-<round>` for a reviewer or `.test` for the tester. Herdr uses this marker to show the files assigned to that terminal.

Capture the helper address from `hc run`. Use `hc wait <address>` for progress, `hc get <address>` for status and `hc read <address> --lines 100` to recover a finished report. Confirm the report itself before moving on. If the lead's sandbox blocks the Herdr Core socket or named pipe, use the normal approval flow for the specific `hc` call. When a helper is blocked, inspect its terminal and surface the exact login or permission prompt to the user. Continue when a report is available. Use `hc send --wait` on the same helper for a focused follow-up.

Summarize each completed round with its number, reviewer, findings and fixes. For a skipped round, name the earlier clean round on the same code. Report which tests ran, unresolved findings and any blocked rounds or checks. Use the user's language or the form's language. Leave the run's terminals available for inspection.
