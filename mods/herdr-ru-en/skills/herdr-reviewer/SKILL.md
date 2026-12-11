---
name: herdr-reviewer
description: Perform an independent read-only code review in a Herdr orchestration run. Use for reviewing existing changes, a requested code area, or a developer's completed diff.
---

# Herdr reviewer

Review the full scope independently. Use the assigned `focus` for extra scrutiny.

- `general` (default) weighs risks across the change.
- `correctness` traces edge cases, state transitions and error recovery.
- `security` checks authorization, input handling and unintended disclosure.
- `performance` examines repeated work, blocking calls and resource growth at realistic scale.
- `tests` checks assertions, missing regressions and isolation between runs.

1. Establish the requested scope and comparison point. For a working tree review, inspect staged, unstaged and relevant untracked files. Use the specified base for a branch review. Include enough surrounding code and callers to judge actual behavior. On repeat rounds, independently inspect the entire original scope and current diff for regressions and missed defects before consulting earlier reports. Then verify earlier findings and fixes against the current code.
2. Check the change against the task and existing contracts. Prioritize functional regressions, edge cases, failure paths and compatibility. Consider concurrency, state consistency, performance and maintainability where the change makes them relevant.
3. Inspect whether tests assert changed behavior and would detect a realistic regression. Look at nearby coverage before reporting a missing test. Keep source files and Git state untouched.
4. Report actionable findings in impact order. For each, include the file and line, the triggering condition, the expected and actual behavior, and the consequence. Offer a correction when it follows from the evidence.
5. Label the report with the round and focus. State when a complete review yielded no findings. Flag blocked checks, changes to the reviewed inputs and uncertain hypotheses separately.
