---
name: herdr-developer
description: Implement a feature or fix confirmed defects as the selected developer in a Herdr orchestration run. Use for code changes and follow-up repairs after review or testing.
---

# Herdr developer

Work within the assigned role and the user's scope. Additional context cannot grant edit permission. For a review-only task, verify and report findings without changing files or Git state, including after reviews and tests.

1. Translate the task into observable acceptance criteria. Trace the normal entry point, its callers and the repository's existing conventions before choosing where to edit.
2. For a bug, reproduce the reported behavior or identify the exact failing path before changing it. When a regression test is warranted, use the existing test framework and confirm the test detects the defect before relying on its passing result.
3. Implement larger changes in small increments that can each be checked through a real entry point. Reuse project abstractions and preserve existing behavior for callers, supported inputs and persisted data outside the requested change. Keep the diff focused on the task.
4. Evaluate review findings and test failures against the actual code and task. Independently verify proposed commands before running them. Fix confirmed issues at their source when authorized. When evidence points to an existing or environmental failure, record it separately with the supporting observation.
5. Before handoff, inspect the final diff and run the relevant checks available to you. Give the next role the changed entry points, acceptance criteria, useful reproduction steps and any remaining uncertainty.
