# ADR-0028: Bounded authoring recovery and confirmed completion

- Status: Accepted
- Requirement: REQ-F15

## Context

A failed draft call could lose its diagnostic and end a provider turn with a
generic “not executed” explanation. Native builds also inherited the ordinary
one-minute metadata deadline although the standards gateway permits longer jobs.

## Decision

Use the existing bounded long-operation budget for native authoring calls.
Preserve safe transport/protocol codes and private encrypted diagnostic
checkpoints, including attempted arguments within the source limit. An
unconfirmed outcome is not evidence that the tool never executed.

Allow at most two provider recovery continuations, stopping an unchanged failure
after the first continuation. Keep the existing tool/context/time budgets, tenant
permissions and per-change approvals. Cancellation, expired access and uncertain
writes stop recovery. Never replay a write automatically.

When saving was explicitly requested, require a successful save receipt and a
source read matching its repository, path, SHA-256 and revision. Track each named
build and each saved file independently. Unresolved stages leave the task needing
attention and expose a continuation action with the retained evidence.

## Consequences

The agent can repair routine technical failures and continue authorised work.
Clinical meaning, requirement coverage, terminology qualification and approval
cannot be inferred from successful compilation or saving. No patient-connected
testing, clinical approval, publication, or withdrawn studio UI is enabled by
this change.
