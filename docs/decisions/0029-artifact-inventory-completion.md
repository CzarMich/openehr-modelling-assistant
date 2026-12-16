# ADR-0029: Artifact inventory and evidence-based completion

- Status: Accepted
- Requirement: REQ-F15

## Context

A provider could finish a bulk authoring request after one valid draft, despite
explicitly reporting other model families as unfinished. Delivery wording such
as "all on the repository" was not recognised. Saving a task handoff was also
mistaken for saving an artifact. Raw DOCX text did not retain table boundaries.

## Decision

Maintain a conversation-scoped, encrypted authoring inventory with exact source
attachment hashes (or the current text request when no attachment exists),
stable artifact IDs, destination paths and proposed source requirements with
locators. Extend an inventory instead of silently dropping unfinished families.
Select one family at a time; refuse accidental rebuilding of verified items.

Completion requires the current source hash to pass native validation, each
proposed requirement to map to inspected model paths, an actual artifact save
receipt, and readback at the same hash and revision. Changed drafts invalidate
stale coverage and delivery evidence. Task metadata is never repository evidence.
These checks establish technical delivery of the declared inventory, not that an
agent's inventory or clinical mapping is clinically complete.

For bulk requests allow up to twelve provider invocations within the existing
shared tool/context/time budgets. Stop on unchanged progress, a precise external
blocker, cancellation, expired access or uncertain writes. Preserve exact-change
human confirmation. Incomplete inventories and unresolved handoffs remain
needs_attention, with their evidence retained for continuation. This extends
the earlier bounded build-recovery decision.

Extract DOCX logical paragraphs/tables with source locators, cell spans and merge
markers. Include available notes/headers/footers as labelled parts. Report actual
omitted images/embedded content and limits. Never render imported markup or
follow external relationships. Lazily refresh legacy derived text only after
verifying the original SHA-256; preserve original bytes and restart changed
pagination from zero.

## Verification and limits

Browser-backend tests cover five synthetic families, encrypted restart recovery,
per-item validation/coverage/save/readback, stale evidence, metadata handoffs,
lazy tool dispatch, cancellation/write fences, DOCX table structure and upload
refresh. An optional digest-pinned native-engine test compiles five synthetic
variants with real dependencies; repository receipts in that test are synthetic.
It does not prove external GitHub acceptance, a particular provider's clinical
reasoning, complete source coverage, Designer import or clinical approval.

Terminology findings and clinical review remain explicit. English-valid drafts
are not blocked solely by incomplete secondary translations. This decision adds
no studio interface and does not change patient-connected CDR access.
