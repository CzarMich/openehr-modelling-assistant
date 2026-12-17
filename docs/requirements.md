# Requirements — openEHR Modelling Assistant

> Part of the [Specification-Driven Development docs](README.md). Each requirement
> has a stable ID (`REQ-F#` functional, `REQ-N#` non-functional). IDs are
> referenced by [architecture.md](architecture.md), the
> [decision records](decisions/), and the [traceability matrix](traceability.md).
> When behaviour changes, update the requirement here **first**, then the design,
> code, and tests that cite it.

## Purpose

The openEHR Modelling Assistant exposes openEHR domain knowledge — archetypes,
templates, guides, examples, terminology, and Reference/Archetype Model type
specifications — to AI agents over the [Model Context Protocol](https://modelcontextprotocol.io).
It is a *knowledge and authoring-assistance* server: it helps agents discover,
explain, design, and review openEHR artefacts. It is **not** a clinical data
repository and stores no patient data.

## Functional requirements

| ID | Requirement | Primary capability surface |
|----|-------------|----------------------------|
| **REQ-F1** | Search and retrieve archetypes and templates from the openEHR Clinical Knowledge Manager (CKM), with relevance scoring and result sizing. | Tools `ckm_archetype_search`, `ckm_archetype_get`, `ckm_template_search`, `ckm_template_get` |
| **REQ-F2** | Discover and retrieve implementation guides by category, and look up ADL constraint idioms. | Tools `guide_search`, `guide_get`, `guide_adl_idiom_lookup`; resource `openehr://guides/{category}/{name}` |
| **REQ-F3** | Discover and retrieve curated worked examples (AQL, FLAT, STRUCTURED payloads, gold-standard ADL archetypes). | Tools `examples_search`, `examples_get`; resource `openehr://examples/{kind}/{name}` |
| **REQ-F4** | Resolve openEHR terminology IDs, codes, and rubrics. | Tool `terminology_resolve`; resource `openehr://terminology` |
| **REQ-F5** | Look up Reference Model, Archetype Model, and BASE type specifications, including per-class attribute/function/invariant detail (BMM-backed). | Tools `type_specification_search`, `type_specification_get`; resource `openehr://spec/type/{component}/{name}` |
| **REQ-F6** | Provide guided MCP prompts for explaining, designing/reviewing, and exploring openEHR artefacts (archetypes, templates, AQL, simplified formats, terminology, type specs), plus ADL syntax fixing and translation. | `src/Prompts/*` (14 prompts) |
| **REQ-F7** | Expose retrievable resources for guides, examples, type specifications, and terminology via stable `openehr://` URIs. | `src/Resources/*` |
| **REQ-F8** | Offer argument auto-completion for guide names, example names, and specification components. | `src/CompletionProviders/*` |
| **REQ-F9** | Serve over two transports: `streamable-http` (default) and `stdio` (CLI/desktop clients). | `public/index.php`, `Helpers/CliOptions` |
| **REQ-F10** | Publish always-on server instructions encoding global tool-usage policy (Guide-First, Spec-Lookup-First, Digest-First, Examples-First). | `resources/server-instructions.md` |

## Non-functional requirements

| ID | Requirement | Rationale |
|----|-------------|-----------|
| **REQ-N1** | All openEHR-standard content must be grounded in authoritative sources (`specifications.openehr.org`, CKM, BMM); never invented from model memory. | Correctness of clinical/standards content is the product's core value. → [ADR-0005](decisions/0005-spec-aligned-content-retrieval.md) |
| **REQ-N2** | Every application class has a mirrored `*Test`; external HTTP (CKM) is mocked, never called live in tests. | Deterministic, offline-capable test suite. → [ADR-0002](decisions/0002-single-ckmclient-http-boundary.md) |
| **REQ-N3** | Code follows PSR-12 and passes PHPStan static analysis before merge. | Maintainability and reviewability. |
| **REQ-N4** | MCP capability discovery is cached at startup to keep server boot fast. | Responsiveness under repeated client connections. → [ADR-0001](decisions/0001-attribute-driven-discovery.md) |
| **REQ-N5** | The runtime is Docker-only and reproducible; no host PHP/Composer is assumed. | Consistent environment across maintainers (WSL2 on Windows). → [ADR-0004](decisions/0004-docker-only-runtime.md) |
| **REQ-N6** | Run the official MCP conformance suite against its explicit expected-failure baseline and separately verify the actual product tools over HTTP. | Interoperability with arbitrary MCP clients. |
| **REQ-N7** | Guide and prompt content is concise and scannable, optimised for AI context economy. | Content is consumed by agents under token budgets. → [ADR-0003](decisions/0003-prompt-policy-split.md) |
| **REQ-N8** | The requirement↔code↔test↔decision traceability map is machine-validated in CI; a missing artefact, dangling path, or index/map disagreement fails the build. | Keeps the SDD chain from silently rotting. → [ADR-0006](decisions/0006-machine-checked-traceability.md) |
| **REQ-N9** | Every published MCP tool schema is validated in CI: closed input schemas (`additionalProperties: false`, nullable optional enums, numbers bounded so out-of-range values are rejected rather than clamped), search results returned in a `{items, total}` envelope that is itself closed and `required`, and output payloads conforming to their declared `outputSchema`. Authoring recipe: [conventions.md](conventions.md#mcp-capabilities-authoring). | The SDK validates tool *input* against `inputSchema` but never validates tool *output*, so the output contract has no runtime enforcement — CI is the only thing standing between a schema edit and a broken wire contract. |
| **REQ-N10** | `docs/install.md` documents independent deployment of this fork and keeps all relative links resolvable. | The product does not require the upstream hosted service; ADR-0008 supersedes its installation contract. |

## Current extension boundaries

Native ADL 2/OPT 2 compilation and AQL syntax parsing are available through the optional engine. Exact-template structural AQL validation and read-only CDR execution are available in the dedicated workspace. Complete legacy OET/AOM coverage, full project/team RBAC and a visual editor remain separate work. See CAPABILITIES.md for exact scope. No model SDK or client plugin is required.

## Modelling platform requirements

| ID | Requirement | Implementation |
|---|---|---|
| **REQ-F11** | Configurable branding and named CKM sources. | landed; exact boundaries in CAPABILITIES.md |
| **REQ-F12** | Provider-neutral persistent projects, artifacts and revisions. | landed; exact boundaries in CAPABILITIES.md |
| **REQ-F13** | Draft OET generation, bounded validation and structural diff. | partial; exact boundaries in CAPABILITIES.md |
| **REQ-F14** | Optional local/FHIR terminology, canonical discovery, review-only translation, independent versions, explicit bindings and provenance. | partial; exact boundaries in CAPABILITIES.md |
| **REQ-F15** | Authenticated browser chat using one configured sign-in method (OIDC when configured; local identity otherwise), provider-correct session renewal preserving unsent work, and MFA-gated native signup after owner setup, immutable owner-controlled shared-connection grants, five-attempt native sign-in lockout and email-free code/admin recovery, personal or explicitly authorised shared Claude/Codex/Copilot Studio connections, grounded tool calls, private conversation history grouped into user-managed chat projects, streaming and activity indicators, clickable single/multiple decision options, explicit confirmation of model writes a built-in user guide available before sign-in, and compact artifact browsing with full-list filtering and pagination. | landed; exact boundaries in CAPABILITIES.md |
| **REQ-N11** | Authenticated bounded transport and redacted failures. | landed; exact boundaries in CAPABILITIES.md |
| **REQ-N12** | Client-neutral deployment and truthful capability documentation, with validated container package creation, Dev-first automatic production delivery and versioned releases. | landed; exact boundaries in CAPABILITIES.md |

| **REQ-F16** | Persist exact-revision governance and immutable audit events; permit clinical approval only through an independent authenticated human session after qualified validation, never through an AI/MCP caller. | `Application/ModelGovernance`, `Domain/Governance`, `Rest/ReviewApi`, browser review workspace |

## Queryable project requirements

| ID | Requirement | Primary capability surface |
|---|---|---|
| **REQ-F17** | Persist typed requirements, decisions and exact model/evidence links; answer element rationale and requirement coverage deterministically, with stale/missing/unexecuted evidence and declared clinical satisfaction kept distinct. | `model_traceability_*`, shared application/domain services and repository/audit contracts |

| **REQ-F18** | Separate deterministic document validation stages and formal QA findings; connect exact repository revisions to recorded provenance, requirements and authentic validation/review evidence without inferring release qualification. | `model_validate`, `model_qa`, `model_project_qa` and shared services |

| **REQ-F19** | Support source-bound CKM service authentication and bounded federated discovery with explicit source/version provenance, failures, result-window limits and no credential disclosure or source substitution. | `ckm_federated_search`, `CkmClient`, shared knowledge port/application service |

| **REQ-F20** | Negotiate supported MCP revisions, advertise only delivered capabilities and continuously verify actual HTTP/stdio discovery, prompts, resources, completion, errors and security boundaries. | MCP adapter and isolated product/official acceptance |

| **REQ-N13** | Support PostgreSQL governance with atomic, hash-preserving migration and optional bounded, tenant/revision-scoped model caching that cannot override authorization or audit authority. | AuditStore, immutable model reads and real service acceptance |

| **REQ-F21** | Compile validated ADL 2 templates into OPT 2 ADL and supported OET/ADL 1.4 into OPT 1.4 XML with complete primary-language terms, nonblocking secondary-translation diagnostics and explicit hash-pinned dependencies, revalidate serialized output, inspect native paths and parse AQL; atomically persist native builds and revision/compiler evidence without clinical approval. | Native engine port, private engine sidecar, MCP and project build service |

| **REQ-F22** | Preserve exact externally supplied original bytes, distinguish source declarations and format detection from conformance, record protected idempotent import provenance, reject original mutation and prevent imports from implying clinical approval. | `model_import_inspect`, `model_artifact_import`, `model_artifact_provenance`, original repository port and browser source download |

| **REQ-F23** | Provide profile-private CKMs without duplicating enterprise sources, personal GitHub/GitLab artifact destinations with persistent profile/project folder defaults, separate folders for every supported artefact type, default stable-path artefact versioning with hash detection, repository-first designer sources for template authoring and deliberate CKM upgrades, current/history/exact-version references, unchanged-save reuse and confirmed revision-conditional saves with exact archetype dependency packages for templates and previewed moves of a chat’s saved artefacts into its project folder, bounded source-file extraction and PNG/JPG interpretation with composer attachment previews for modelling, private recoverable draft/evidence checkpoints and resumable browser progress across interruptions without replaying unconfirmed writes, activity-based session continuity, and revocable read-only chat snapshots for authenticated workspace users. | Browser personal connections, attachment tools and snapshot sharing; limits in [browser chat](BROWSER_CHAT.md) |


| **REQ-F24** | Provide a separate AQL workspace with native syntax and exact-template path validation, model-derived queries, automatic revision-pinned template dependency loading, exact-path completion and assistant query drafting directly into the query editor from loaded artefacts, bounded encrypted revision-aware archetype caching, profile-private encrypted CDR connections, standard read-only Query API execution, cancellation, bounded results, user-and-environment-scoped saved queries/history and remote template inspection while prohibiting AI query execution, result access and reads of potentially identifying query-library contents; results are not persisted. | [CDR workspace](CDR_WORKSPACE.md), provider-neutral CDR adapter and controlled MCP tools |

| **REQ-F25** | Execute browser AI tasks with configurable context budgets, selective tool/source retrieval, bounded session affinity and independent-review isolation; persist project task handoffs, exact drafts, dependency packages and usage/evidence outside chat history; keep exact validation failures and secondary translation warnings visible across paged results and resumed turns while preserving repository/decision authority, identity boundaries and revision-conditional writes. | [Task execution](TASK_EXECUTION.md), browser task orchestrator and provider adapters |

Template source validation accepts an optional leading UTF-8 BOM for inspection
while retaining original dependency bytes and hashes (REQ-F13). Fixed template
constraint messages may identify the input field/source index; arbitrary exception
text and source content remain redacted (REQ-N11). No draft check confers approval.

### Shared artifact repository fallback

A published workspace Git repository is the artifact fallback. Explicit conversation/project choices and saved personal repository preferences take precedence; existing saved enterprise artifacts are not moved automatically. Only the published default is made available without general shared-connection access. Artifact writes still require the existing confirmation and revision checks.

OET export requirements (REQ-F13, REQ-F21): include schema-required metadata and validate exact OET against the pinned published schema before compilation or an external package save. Report field/location diagnostics and keep schema, bounded compiler results, actual Designer import and clinical approval distinct. See [OET export validation](OET_INTEROPERABILITY.md).

Repository interoperability: reuse one canonical archetype identifier across clinical folders; reject duplicate source paths before authoring or saving and pin shared source bytes in package manifests. See [OET interoperability](OET_INTEROPERABILITY.md).


- **REQ-F26** — Retain a compact model repository with exact source, revision metadata, download and paginated artifact lists. Full node, form, authoring and analytics views are withdrawn at the owner’s request. See [current scope](MODELLING_STUDIO.md).

Draft-authoring execution (REQ-F15): native long operations must not inherit the short metadata deadline. Retain safe failure codes and exact encrypted modelling inputs, show failure reasons after reload, perform bounded provider recovery, and leave unresolved builds needing attention. Cancellation, access failures and uncertain writes prohibit automatic continuation; exact-change approval and clinical review remain distinct.


Bulk authoring completion (REQ-F15): track all proposed required model families
in a durable, source-pinned inventory. A successful draft or saved task handoff
does not satisfy delivery. Require current native validation, source requirement
mapping to inspected paths, exact artifact save receipts and matching revision
readback per item; preserve incomplete status and precise blockers. DOCX inputs
retain logical table coordinates and actual extraction limitations; refresh
legacy derived text without modifying original bytes. Technical delivery does
not certify clinical completeness or approval.

REQ-F15 chat continuity includes authenticated additions during active execution, ordinary-composer continuation, precise internal plan repair and retained user ordering. Additions invalidate pending write approval; they never authorize clinical decisions or replay completed writes.

REQ-F15 continuation retains the active family, exact draft, stage, source cursor and save/readback receipts across provider contexts and process restart. Optional Leticia guidance stays local with immediate accessible icon labels; clinical authoring and approval remain with their existing workflows.

REQ-F15 exact-change save reviews allow 15 minutes and display their deadline. Expired, declined and interrupted reviews are explicit pre-execution outcomes; retain drafts and never describe them as uncertain repository writes or replay them automatically.

REQ-F15 pending exact-change reviews and tool calls must settle before provider completion closes a turn. Duplicate or late review events cannot leave active controls after a terminal tool result. Failed confirmation requests refresh authoritative read-only status, preserve unsent input and never replay a write automatically.

REQ-F15 source/clinical findings belong to exact inventory items and must expose concrete resolution options and a recommendation. Continue independent families and retain editable private drafts of verified portions, leaving unknown clinical definitions and scoring unresolved. Partial drafts remain incomplete, and existing validation, inspected-path coverage, terminology, confirmation and readback checks still govern repository saves. Selecting an item never clears its finding; explicit resolution retains a justification without granting clinical approval. Saved template packages disclose outstanding findings in their review manifest. Short authoring follow-ups retain the existing inventory scope.

Authoring recovery distinguishes bounded report-transport failures from invalid models, and expired or declined save reviews from uncertain writes. Preserve complete source requirements and exact drafts; continue independent inventory items. Expose a recommendation and concrete recovery options, requesting a fresh exact-change review or operator decision where required. Never replay an uncertain write, weaken clinical constraints to fit transport, silently approve a save, or mark deferred work complete. Source/clinical decisions remain open until justified.

Private native model reports have a 16 MiB response budget and their duplicated browser MCP envelopes a 64 MiB budget. Editable model sources remain limited to 2 MiB; generated OPT/web-template files allow 8 MiB each, with a 32 MiB package review budget. Ordinary response and clinical-data budgets remain separate.

REQ-F15 delivery requests such as “upload all the created templates” activate the existing authoring plan and its validation/save/readback tracking. Authenticated additions delivered during a running response refresh that request classification before the next tool. A status question does not cancel active work; explicit inspection-only, pause and no-save instructions narrow it. Read-only questions on a new turn remain read-only. Plan refusal is a definite typed result rather than an uncertain tool execution.

REQ-F15 bulk authoring may align a build name to exactly one unfinished runnable inventory item, recording the selection normalization without changing requirements, paths or model constraints. Unknown, ambiguous, completed or blocked targets are not automatically selected. An explicit successful selection retires only its corresponding stale name-mismatch finding. Server-internal errors remain distinct from compiler validation and argument rejection.

Native model-report transport requires a bounded 1 GiB application memory limit in the managed runtime and default Compose setup. Production promotion raises smaller legacy limits while preserving larger operator limits, CPU settings, reservations and storage. Single-request packaged tests of the reported model failed at smaller limits and completed the full seven-entry model at 1 GiB; this is technical evidence, not clinical approval.

Browser sessions default to a 30-minute idle expiry (operator setting `CHAT_SESSION_IDLE_SECONDS`, 300–28800 seconds). Active authoring renews the authenticated session even in a background tab; idle hidden tabs do not renew it. Renewal preserves the original authentication age and bounded absolute session lifetime. A disconnected model response is a transport finding, never successful compilation. Exact family recovery retains technical findings until verification and does not override genuine source or access restrictions. Runtime diagnostics retain exception types and stack frames only, excluding tool content, arguments and exception messages.

Recognised technical draft-status annotations are recorded separately from an exact selected model identity. Normalisation retains clinical/source findings and never guesses another family or removes a clinically meaningful qualifier. Diagnostic output uses a bounded non-blocking queue; the privacy and blocked-sink fixture runs in CI.

Saved repository artifacts expose their computed revision/hash metadata before large content. The read-only package verification tool verifies manifest source, pinned dependencies and declared outputs at one immutable commit, returns no artifact bytes, and never claims semantic validation or clinical approval. Its source-free receipts persist across context rotation; repeated pinned reads default to metadata after the first result, with explicit content retrieval available and access rechecked.

A complete package verified on the current branch can establish existing delivery/readback when it exactly matches the retained validated draft and covered requirements. The receipt records verified-existing origin and writePerformed=false, preserves source/clinical findings, and never fabricates a save operation. Historical-only, mismatched, unvalidated or uncovered artifacts cannot establish this delivery evidence. Mutable branch checks are never reused from turn-local receipt caches.

For openEHR existing-package reuse, the OPT hash must also match compilation evidence tied to the exact current draft source; a manifest's own hash assertions alone are insufficient. Missing compiled-output evidence requires one exact retained-draft compilation, not repeated repository reads.

An explicit request to resolve a planning finding during review may update that finding and its audit history without activating artifact authoring or delivery. Inspection-only, paused and negative instructions remain read-only; source-backed justification, exact item scope and all clinical/source validation gates remain required.

### REQ-F27 — Original local archetype authoring and unique draft revisions

After a bounded reuse search, the agent can author a clinically motivated original ADL archetype, including its own first local draft edition. Missing CKM matches, external edition information or licensing verification do not prevent an independently authored proposal. Restricted source text and access controls are not bypassed. Native validation, assumptions, source references and unestablished standard-instrument equivalence remain explicit. Exact private archetype drafts are hydrated into template builds and reviewed packages without retranscription. Original-source findings remain open while structural validation, real-path coverage, confirmed delivery and readback continue independently. Delivery counts and design-compliance counts remain separate. Existing third-party and shared-source protections remain enforced.

Every new or edited authored ADL/OET draft revision receives a fresh UUID before validation and review. A durable, atomic application registry retains UUID reservations and binds UUIDs to exact source hashes; it rejects reuse for changed bytes. The logical model identifier and earlier immutable source revisions remain preserved. One-field and terminology-binding edits require a fresh UUID and validation. Unchanged source reuse/readback does not create another authored revision.
