# ADR-0032: Live chat additions and internal plan repair

Status: Accepted

Authenticated users can add information during an active modelling task through the normal composer. The active Codex turn receives additions using turn/steer with its exact turn ID. Other providers incorporate additions at tool boundaries or a bounded continuation. An already completed operation retains its receipt and is never replayed to deliver an addition. Native protocol reference: https://learn.chatgpt.com/docs/app-server.

Updates are scoped to the conversation owner, persisted once by message ID and shown with delivery status. They supersede pending choices and invalidate pending write approval. The agent must reconcile them before proposing another exact write. This does not bypass confirmation, grant clinical approval or guarantee lower billed token usage. Stop remains explicit cancellation.

Routine plan IDs and paths are normalized inside the selected artifact folder with recorded evidence. Source document/table references remain separate from output artifact paths. Precise argument errors re-enter bounded modelling recovery instead of requesting user authorization again. Chosen order and authoring intent survive follow-up ordering instructions; source candidates still require inspection, compilation and clinical review.

The ordinary composer continues stopped tasks; repeated saved-progress buttons are removed. Source reads support bounded searches for headings/table locators without changing source bytes or hashes. Checkpoints remain private and conversation-scoped.

Verification: live-updates unit/HTTP tests cover authenticated ownership, idempotency, exact in-flight receipts and stale approval prevention. Codex protocol/provider tests cover active-turn delivery and fallback. Authoring and recovery tests cover output-path normalization, retained ordering, targeted source reads and automatic repair. Synthetic browser tests cover sending while active without Stop and the ordinary continuation composer. These checks do not certify clinical content.
