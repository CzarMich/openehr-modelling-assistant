# Testing

Current migration checks compile and publish `dotnet/Modeller.Mcp`, preserve the assistant's catalogue and tool input/output schemas, exercise basic HTTP and stdio retrieval, and reject unauthenticated HTTP requests. Run:

```sh
dotnet build dotnet/Modeller.Mcp -c Release
python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll
python3 scripts/spec-check.py
python3 scripts/spec-check-test.py
python3 scripts/test-image-delivery.py
```

Hosted CI builds the primary production image, verifies that PHP and its entrypoint are absent, and repeats the basic smoke against the image. Existing Node browser checks remain in CI. Managed application image builds stay off development and production servers.

The owner deferred broader validation. Authentication/authorization attack cases, repository adapters, additional stored-data variants and repository providers, external engine/CDR interactions and full template/OPT conformance remain pending. See [migration scope](DOTNET_MIGRATION.md). Imported C# tests and archived PHP tests are not evidence of qualification unless explicitly run against this product and recorded with its revision and actual inputs. The former PHP testing instructions are preserved under `legacy/php/docs/testing.md`.

Keep historical compiler and AMCDR acceptance reports with their exact producing source revisions. They do not automatically qualify a new application runtime. Never report technical test success as clinical approval.

Migration-specific gates additionally cover resource autocomplete, the native model CLI, actual PHP-produced snapshot reads/amendments, protected ledger-evidence classification and internal PostgreSQL audit migration. These are bounded synthetic checks; full clinical/CDR conformance remains deferred. Shared model caching is inactive and reported as an open finding, not a test pass.

The native studio gateway is exercised by scripts/test-studio-ingress.py with the pinned Caddy image. It starts the prebuilt gateway with synthetic echo upstreams and verifies application/browser routing, unchanged body hashes, separate studio/model body limits, unrelated-route refusals and a native operation lasting beyond the ordinary 30-second browser timeout. Signed C#/native service acceptance remains in dotnet/tests/studio-contracts.py.


## Bulk authoring and DOCX evidence

Run node --test test/authoring-inventory.test.mjs from chat for durable
five-family workflow and structured DOCX fixtures. Set NATIVE_AUTHORING_ENGINE
to a previously hosted-built, digest-pinned engine image to run the optional
isolated native compilation test. It uses no network, user credentials or real
repository writes. The normal CI suite covers orchestration without requiring
a local image. Native-engine acceptance on hosted CI remains separate.

Do not describe a technical delivery result as clinical approval or proof that
all clinical concepts in an uploaded document were identified. Requirement-path
mapping is a reviewable proposal. Actual terminology, clinical and source-image
limitations remain open findings.

Live additions and planner recovery: run the live-updates, codex, providers, authoring-inventory and build-recovery Node tests. Browser acceptance verifies an enabled composer during execution, delivery receipts, no automatic Stop, and no repeated saved-progress button. These are synthetic workflow checks; clinical review and exact save confirmation remain separate.

Compact workspace actions retain native button semantics, readable labels, tooltips and visible keyboard focus. Verify desktop/mouse and mobile/touch layouts, project actions and composer operation.

Durable/local guidance checks cover task-execution restart evidence, selected authoring continuation, native OET routing through WorkspaceTools, honest inspection failure status, immediate action labels, and Leticia's local dialogue/guidance with no API requests. Existing ownership, confirmation, source-isolation, reduced-motion and mobile layout checks remain required.

Family-selection recovery distinguishes rejected arguments from native compiler findings: a corrected selected-family build clears only the earlier selection rejection, while a genuine failed artifact remains unresolved if another artifact succeeds.

Save review outcomes: `chat/test/approval-wait.test.mjs` verifies expiry, late-confirmation refusal and distinct cancellation/interruption before execution. HTTP confirmation tests verify zero writes after cancellation and persisted public diagnostics; browser package review shows the deadline. Waiting does not consume the active modelling-turn budget.

Stale-review regression checks cover early provider completion with an unresolved tool, HTTP review lifetime through confirmation, duplicate/late approval events and rejected confirmation recovery. Browser checks preserve unsent composer text and assert a single explicit POST, with no automatic write replay.

Open findings: authoring-inventory regressions cover continued independent work, retained partial drafts, mandatory concrete options, explicit resolution history, short follow-up scope and enforced access/capability stops. FHIR inventory checks retain per-resource qualification. Template-package checks prove unresolved findings are included in the exact review manifest without changing source hashes or performing writes during preparation. Missing coverage and invalid drafts remain unsavable.

Saved-model readback preserves authoring findings and their resolution options through package loading and successful technical AQL inspection; an imported metadata claim cannot grant clinical approval.

Authoring recovery regressions cover oversized private reports with declared and streamed lengths, exact output hashes, unchanged ordinary response budgets, deferred exact-save reviews, independent inventory progression, durable review state, generated-output retention and immutable Git blob integrity. These synthetic checks do not establish clinical completeness or approve a repository write.

Authoring-intent regressions use the reported upload wording through authenticated HTTP and the browser, retain the same inventory across page refresh, apply live authoring continuations before plan operations, preserve active work through status questions, and enforce explicit inspection/no-save boundaries. Synthetic receipts remain distinct from real repository writes and clinical approval.

Model-build recovery tests exercise exact unique inventory alignment, completed/unknown/single-family refusal, HTTP trace item identity, retirement of repaired selection errors without hiding actual service failures, distinct JSON-RPC internal errors, and production memory-budget preservation. An isolated packaged replay of the retained four/seven-entry investigation request compares bounded application limits without repository or CDR writes.

Browser sessions default to a 30-minute idle expiry (operator setting `CHAT_SESSION_IDLE_SECONDS`, 300–28800 seconds). Active authoring renews the authenticated session even in a background tab; idle hidden tabs do not renew it. Renewal preserves the original authentication age and bounded absolute session lifetime. A disconnected model response is a transport finding, never successful compilation. Exact family recovery retains technical findings until verification and does not override genuine source or access restrictions. Runtime diagnostics retain exception types and stack frames only, excluding tool content, arguments and exception messages.

Recognised technical draft-status annotations are recorded separately from an exact selected model identity. Normalisation retains clinical/source findings and never guesses another family or removes a clinically meaningful qualifier. Diagnostic output uses a bounded non-blocking queue; the privacy and blocked-sink fixture runs in CI.

Saved repository artifacts expose their computed revision/hash metadata before large content. The read-only package verification tool verifies manifest source, pinned dependencies and declared outputs at one immutable commit, returns no artifact bytes, and never claims semantic validation or clinical approval. Its source-free receipts persist across context rotation; repeated pinned reads default to metadata after the first result, with explicit content retrieval available and access rechecked.

A complete package verified on the current branch can establish existing delivery/readback when it exactly matches the retained validated draft and covered requirements. The receipt records verified-existing origin and writePerformed=false, preserves source/clinical findings, and never fabricates a save operation. Historical-only, mismatched, unvalidated or uncovered artifacts cannot establish this delivery evidence. Mutable branch checks are never reused from turn-local receipt caches.

For openEHR existing-package reuse, the OPT hash must also match compilation evidence tied to the exact current draft source; a manifest's own hash assertions alone are insufficient. Missing compiled-output evidence requires one exact retained-draft compilation, not repeated repository reads.

Planning correction regression tests cover review-plus-resolution requests, exact-item audit history, unaffected source gaps, and rejection of authoring operations during a planning-only correction. Explicit read-only, pause, diagnostic and negative instructions remain protected.

Original-local-model checks: C# application tests exercise generated identifiers, primary-language terms, embedded provenance, unknown external editions and missing-engine honesty. UUID tests cover one-field/OET revisions, exact-source reuse, old UUID rejection and concurrent reservations. Browser-backend tests cover checkpoint restart, exact archetypeDraftIds hydration, protected review scope, local source update conflicts and source-incomplete draft delivery without a green compliance result. Run dotnet/tests/oet-contracts.py with --sdk-image and optional --engine-image set to previously hosted-built digests for actual ADL inspection, OET compilation, exact output hashes and invalid RM-attribute rejection. This is synthetic technical acceptance, not clinical or named-scale qualification.

Managed release smoke checks create an isolated synthetic local archetype proposal, validate a one-field revision with a new UUID, and assert rejection of edited bytes using the old UUID. These checks reserve internal UUID metadata but perform no repository or CDR writes.
