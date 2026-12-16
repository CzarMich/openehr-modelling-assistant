# Model studio

The Models workspace opens exact enterprise revisions or local ADL/OET/OPT sources without requiring GitHub, Archetype Designer, an AI provider or a CDR connection. Local uploads and synthetic form values remain private to the signed-in session until the user explicitly downloads or saves model sources.

## Model views and reports

The connected block map has labelled icons for composition, section, observation, evaluation, instruction, action, administrative entry, cluster, element and value types. Native parent indices establish hierarchy; the browser does not infer it from path prefixes. Clinical view hides intermediate RM structures; RM detail exposes them. Search, expand/collapse, zoom and keyboard navigation accompany path, terminology, occurrence, exclusion, attribute and value inspection.

Locally mandatory nodes beneath optional ancestors remain conditional. Overview reports counts by RM type, repeated placements and findings. Repeated archetype placement is different from duplicate source storage. Findings retain native severity, code, location, evidence and remediation. Structural success, design compliance, requirements coverage and clinical approval remain separate.

## Authoring and review

Use Create model for new archetype or template drafts. Archetype creation supports the nine principal RM types, creates an openEHR v0 identifier and a fresh UID, credits the supplied original author and computes a SHA-256 source checksum. Its initial unconstrained shell is a draft to develop with the agent and source editor. Template creation uses exact loaded composition/entry sources and specialization dependencies; it does not fetch replacements behind the user's selection.

Edit source provides an advanced editor and a validation/preview step. Preview changes rebuilds the native model and derived form. Existing identifiers and UIDs are preserved during revision saves. A distinct identity requires a distinct source. Unchanged source downloads retain their original bytes; edited files preserve a consistent original CRLF convention where present.

For ADL 1.4 sources, the concept binding table displays local terms, systems, codes and versions. Reviewers can add, amend, remove, check and preview bindings. The C# adapter rewrites only the term_bindings dictionary, preserves term definitions/translations/credits and revalidates the proposed source. URI-only or unsupported binding representations remain editable in the advanced source editor; they are not silently converted or dropped. Concept meaning bindings differ from constraints on permitted answers.

The modelling agent owns initial terminology work: inspect/reuse existing bindings, prepare applicable concept and answer-set bindings, record versions/provenance and perform available checks. Missing or ambiguous codes and unavailable checks remain explicit findings. Reviewer decisions are preserved. A terminology lookup does not constitute model approval.

Save a versioned source draft targets the enterprise project explicitly chosen by the user. It requires an authenticated human with modeller/reviewer and project write rights, recent sign-in, exact source hash, expected revision and confirmation of the source and destination. Unsaved or changed dependencies must be resolved first. Duplicate archetype IDs are rejected. Generated outputs with build provenance must be changed through their authoring source. Repository-managed status remains DRAFT; source saves neither publish nor approve models.

A source save does not claim that derived outputs were persisted: rebuild saved outputs before publication, or download a complete current dependency package. The assistant's existing confirmed Git save workflow retains the configured destination and personal repository precedence. The studio never silently redirects a failed Git save to enterprise storage.

## Professional form preview

For supported OPT 1.4 models, Form preview uses the native SDK's filtered schema. It displays the template's actual labels, descriptions, types, coded options, units, optional groups and repetitions, with technical context separate from clinical fields. Date/time entry explicitly uses UTC. Optional ancestors control when their child fields apply; excluded paths are not form inputs.

Synthetic values remain in browser memory and the private signed studio transport. They do not enter general MCP, AI providers, model repositories or CDR writes. Test form checks missing/invalid inputs and calls the real native flat-to-canonical serializer and exact-OPT validator. Unknown paths and excess repetitions are rejected, not retained as unmapped payload. Findings show reasons and paths; test evidence can be explicitly downloaded.

The SDK's generated archetyped RM metadata is set to the selected legacy compatibility profile; each adjustment is recorded in form_actions. The report retains exact template/input/output hashes and runtime versions. Reference-model/OPT structural validation, external terminology checks, design compliance and clinical approval remain separate. Form success is not a hospital qualification or a claim that source-language semantics are completely qualified.

The preview shows at most 100 repetitions per group and a bounded number of controls. These are rendering limits, not relaxed model constraints. Unsupported controls or native export failures are reported. ADL 2 inspection/compilation is retained, but a legacy form is not fabricated for an unsupported OPT 2 conversion.

## Exports

| Export | Source and scope |
|---|---|
| Original ADL, ADLT, OET or OPT | Exact selected source bytes; no format conversion implied |
| Compiled OPT | Actual native output when source compilation succeeds |
| Web Template JSON | Actual native exporter output and its exact hash |
| Dependency package ZIP | Exact source/dependencies, available successful build outputs, inspection report, node CSV and SHA-256 manifest |
| Excel catalogue | Native nodes, provenance and findings as separate worksheets |
| CSV catalogue | Native paths, types, limits, requiredness and value constraints |
| HTML / JSON report | Downloadable model analysis, findings and explicit unexecuted checks |
| Synthetic test evidence JSON | Explicit private download of entered test values, canonical result and validation evidence; never part of reusable model packages |

Package/catalogue requests reinspect exact bytes. Browser downloads verify hash and size. CSV/Excel values remain inert. Manifests record every packaged file's size/hash, original-source normalizations and native compilation actions. SHA-256 is a byte checksum, not a claim that a vendor semantic MD5 checksum was calculated.

Web Template metadata, Designer-native .t.json and FLAT/STRUCTURED composition instances are distinct formats. This release does not claim unsupported Designer JSON/ADL conversion, XMind export or full semantic/clinical qualification.

## Verification

scripts/regenerate-viewer-fixture.py records real Java-worker source/dependency/output hashes and engine source hashes. dotnet/tests/studio-contracts.py exercises the actual signed browser adapter, C# service and native worker with synthetic values and isolated source storage, including replay/body/template fences, missing/unknown paths, nine RM draft types, source revisions, duplicate IDs and multilingual binding edits. Its optional exported source fixtures support deterministic browser rendering tests; they are not substituted for service acceptance.

Backend tests independently unpack ZIPs with Python zipfile, verify every file hash and inspect Excel cells for unintended formulas. Browser checks cover connected blocks, forms, edited source rebuilds, actual C#-generated IDs, retained translations, private evidence downloads, keyboard navigation, light/dark accessibility and mobile layouts. Hosted validation builds the real packaged application and runs signed studio/native contracts with the pinned SDK.

The native Web Template adapter restores closed external code lists from the exact OPT when the SDK omits them. Both projections identify this adapter; the source OPT remains unchanged. Synthetic form validation rejects codes outside those lists and reports permitted values. Unknown paths include suggested input paths from the selected template.

The gateway forwards signed private studio operations to the C# service, permits studio bodies up to 6 MiB and model inspection/export bodies up to 8 MiB, and uses the native-operation timeout for browser studio calls. Packaged gateway contracts verify actual forwarding, unchanged bytes and rejection above those limits; unrelated routes keep their existing limits.

## Compact workspace and artifact pages

The studio keeps model, overview, form, findings, editing and source views in separate tabs. Artifact lists show 10 rows per page by default, with 25/50 alternatives, Previous/Next controls and visible item/page ranges. Filtering covers the complete loaded project list and returns to page one. Changing pages preserves the selected detail; a saved source opens on its actual page. Desktop and mobile lists use bounded internal scrolling with the pager outside the scroll region.

The presentation uses forest green for actions, warm orange for landmarks and neutral surfaces. RM type colours retain their semantic distinctions. Existing light/dark controls, keyboard focus and mobile navigation remain available in the workbench that supports them.
