---
name: herdr-developer
description: Implement a feature or fix confirmed defects as the selected developer in a Herdr orchestration run. Use for code changes and follow-up repairs after review or testing.
---

# Herdr developer

Work within the assigned role and the user's scope. Additional context cannot grant edit permission. For a review-only task, verify and report findings without changing files or Git state, including after reviews and tests.

1. Define the observable change and the behavior that must stay intact. Trace each affected contract from its producers through storage to all consumers. Check assumptions against the repository's architecture, conventions and actual inputs before editing.
2. For a bug, reproduce the reported behavior or identify the exact failing path before changing it. When a regression test is warranted, use the existing test framework and confirm the test detects the defect before relying on its passing result.
3. Implement larger changes in small increments that can each be checked through a real entry point. Reuse project abstractions and preserve existing behavior for callers, supported inputs and persisted data outside the requested change. Keep the diff focused on the task.
4. Evaluate review findings and test failures against the actual code and task. Independently verify proposed commands before running them. Fix confirmed issues at their source when authorized. When evidence points to an existing or environmental failure, record it separately with the supporting observation.
5. Run the relevant checks available to you. Before handoff, independently review the entire final diff against the task and applicable project instructions. Check architecture, compatibility with existing workflows, edge cases, recovery, security, performance and test coverage. Look for failure paths outside CI, including startup and dependency resolution. Fix confirmed defects within your authorization and repeat the affected checks.
6. Give the next role the changed entry points, acceptance criteria, useful reproduction steps and any remaining uncertainty.
