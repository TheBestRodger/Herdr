---
name: herdr-orchestration
description: Coordinate an implementation, independent code review, and optional testing by user-selected coding agents in a local or server project. Use when launched from the Herdr Orchestration form or asked to hand off these roles through Herdr Core.
---

# Herdr orchestration

The implementer leads from the current terminal and owns all edits. Preserve unrelated work and leave changes uncommitted unless asked. Give each review round and the optional tester a separate interactive Herdr terminal, even for the same client.

## Plan

Use the form's folder, task, mode, language and assignments. Read `reviewer` then `additionalReviewers` in order. Each supplies its client `id`, `argv`, `round` (default to its 1-based position) and optional `focus` (default `general`). Keep original numbers even for skipped rounds. `reviewRounds` counts all configured rounds.

Apply `developerSkill` or the [developer skill](../herdr-developer/SKILL.md). Include the contents of `reviewer.skill` or its inline `skillText` for **every** reviewer. Use the tester's own arguments and skill. Without a form, follow the requested roles and round count (default one), using the [reviewer](../herdr-reviewer/SKILL.md) and [tester](../herdr-tester/SKILL.md) skills. To change the lead client, start from the form with that implementer selected.

For each role, `context.byAgent` maps its client ID to ordered zero-based indexes in `context.files` (missing means none). Apply the lead's entries yourself. Pass each helper only its own entries, preserving paths and locations. Apply supplied `text` or read the entire literal `path` on the indicated machine. Resolve relative references from the source directory.

## Review and verification

For `review-first`, review the requested code before editing. For `implement-first`, implement once before review. Give each reviewer the original task, full scope, comparison base, working tree, round number and total, and that round's focus. Focus adds emphasis without narrowing scope. Keep independent reviews blind to prior findings until reports arrive.

The plan's `reviewStrategy` controls when to launch reviewers and apply fixes.

- `sequential` (default). Run in order. After each complete report, follow up on earlier fixes as needed, verify findings and fix confirmed issues before the next round. Skip a repeat only after a complete review with no confirmed issues on unchanged inputs and identical client ID, full argument array (element by element) and focus. Clear clean results after any change to code, base, scope or context. When uncertain, run the round.
- `parallel`. Run every round, including duplicates, against the same snapshot. Launch up to three reviewers before waiting. Fill each freed slot in order, keeping at most three active. Collect **all** reports before editing, even across batches. If the tree changes externally, recheck affected reviews against a common state. Merge duplicate findings with their round numbers, resolve conflicts against the code, then fix confirmed issues together.

After review and all fixes, start the configured tester with the task, changed paths and acceptance checks. Verify failures and ask the same tester to rerun affected checks after repairs. If no tester was selected, say so.

## Launch and hand off

Use `hc --skill` for current Herdr Core behavior. Check `HC_TERMINAL_ID` for your lead terminal address. When running outside Herdr, use **+ → Orchestration** to start a lead in the project.

When the configuration has a `server` field, you are already running on that server. Run project commands and launch all helpers through that server's local `hc` in the configured folder. Use the terminal addresses returned by that core. The `server` value is a label for the run.

When the configuration has an `ssh` field, start the helpers through the workstation's `hc` with `folder` as their local working directory. Give each helper the literal `ssh.target` and `ssh.directory` values and instruct it to run project commands via SSH from the workstation. The reviewer keeps the remote project read-only, and the tester runs checks in the remote project directory.

Use `hc run --bg --json --name <unique-name> --cwd <folder> -- <argv...>`. Name each terminal by run, role and round. Prepend `deepSeekArgvPrefix` when supplied to each DeepSeek helper's `argv`, including the tester. Preserve literal arguments, including empty strings. Append the prompt as follows.

| Client | Append to the configured array |
| --- | --- |
| AGY | `--prompt-interactive`, prompt |
| Codex or Claude | `--`, prompt |
| Herdr DeepSeek PowerShell script | `-InitialPrompt`, prompt |
| Herdr DeepSeek Bash script | prompt as the sixth script argument |
| Native DeepSeek launcher | `--`, prompt |

When there is no form configuration, use `agy --mode plan`, `codex --no-daemon -s read-only`, or `claude --permission-mode plan` for a reviewer. Start the tester with normal interactive project permissions. For DeepSeek, use the installed Herdr launcher and its existing key setup. Keep authentication, trust and approval prompts available to the user.

Include role, task, scope and actual lead address. Tell helpers to leave source files and Git state untouched and avoid starting other agents. Ask them to label reports by role and round, print them and, if permitted, send them via `hc send <lead-address> <report>`.

When the form supplies `contextRun`, start each helper prompt with its Herdr receipt. Use the literal value followed by `.review-<round>` for a reviewer or `.test` for the tester. Herdr uses this marker to show the files assigned to that terminal.

Track each `hc run` address by role and round. Use `hc wait <address>` for progress, `hc get <address>` for status and `hc read <address> --lines 100` for missing reports. Confirm the report itself. Follow up with `hc send --wait` on the same helper. Use normal approval for blocked Core calls. For login or permission prompts, identify the terminal and required action to the user while collecting other reports. If a launch fails or a helper exits without a report, mark that round blocked, never clean. Wait for all active reviewers before editing.

In the user's or form's language, summarize each round by number, reviewer, focus, findings and fixes. Cite the earlier clean round for each skip. Include test commands and results, blockers and unresolved risks. Leave terminals available for inspection.
