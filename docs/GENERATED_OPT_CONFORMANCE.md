# Generated OPT conformance

The compatibility profile is RM 1.0.2 / OPT 1.4. Technical compilation, downstream acceptance, design compliance and clinical approval are distinct results.

## Reproduction

Run `mvn -B -ntp -f engine/pom.xml verify`, then `python3 scripts/template-conformance-build.py --evidence-dir /absolute/empty/evidence`. The directory contains exact requests, dependency hashes, unmodified OPTs, native reports, runtime versions and a build manifest. `--authored-json` also compiles an exact OET authoring response. No post-build uppercasing or constraint relaxation is performed.

`org.openehr.modelling.engine.OptSemanticComparison` accepts engine and Designer OPT paths on the engine runtime classpath. It checks RM structure, existence, occurrences, cardinality, exclusions, value/name constraints, archetype versions and multilingual ontologies, preserving ordered-container placement order. Formatting/prefix and unordered serialization changes are explicitly recorded. Exit codes: 0 equivalent within the supported profile, 1 semantic difference, 2 not compared. Compare source/dependency manifests separately; an OPT cannot establish an absent source hash.

`tests/fixtures/cdr/generated-opt-acceptance.py` is an explicit AMCDR fixture profile. It refuses to run outside the isolated `modeller-opt-db/opt_conformance` database in test mode. Use the actual backend runtime with an empty disposable PostgreSQL database and current backend source. The fixture creates a synthetic tenant, signed-token identity, subject and EHR. It checks registered source bytes before reuse, media types, case-insensitive headers, weak ETags, rejection reasons, persisted values, amendments and AQL values. Open findings cause a nonzero exit; accepted negative cases are never converted into green conformance evidence. Configure `PYTHONPATH` to the exact backend source being tested and record that source revision/overlay separately from the container image digest.

## Verified compiler changes

- Primitive serialization uses canonical uppercase OPT names, including authoring refinements.
- Standard supported Context wrappers/placements, singleton nameConstraint, terminology-qualified local code lists and keyed original_author metadata are accepted without test source substitutions. Unsupported forms still fail explicitly.
- `*` and legacy `-1` unbounded inputs produce proper unbounded intervals. Omitted placement maximum follows the slot or RM collection, rather than a root object's singleton occurrence.
- Distinct archetypes may share a parent attribute; ambiguous duplicate placements remain rejected.
- Missing root/component translations fail with exact archetype, language and code evidence. No language intersection or invented translation is used.
- Inspection reports effective requiredness and optional ancestors. A locally mandatory component below an optional ancestor is an open design finding, even when compilation succeeds.
- Excluding a mandatory source node is a narrowing, while a container whose minimum can no longer be satisfied remains rejected.

## Existence semantics

ADL 1.4 specifies 1..1 for an explicitly constrained attribute with omitted existence. An RM attribute omitted entirely from the archetype retains its RM optionality when materialized. Explicit optional event state stays optional. Blanket relaxation is not a correction. Source: https://specifications.openehr.org/releases/AM/development/ADL1.4.html#_existence

## Qualification boundaries

John's original wound-management OET/ADL and Designer exports are unavailable. His exact model and engine-versus-Designer equivalence are therefore not verified. NICE QS49 statement 5 supplies context for a synthetic advice/contact example, not an archetype specification or clinical approval. https://www.nice.org.uk/guidance/qs49/resources/surgical-site-infection-2098675107781

No FerroEHR or EHRbase installation was configured for this task; their enforcement remains unverified. Missing MCP/CDR configuration is an unexecuted stage, not authority to bypass patient-connected governance. The disposable acceptance fixture does not access a patient-connected CDR. External terminology membership, unsupported legacy constructs and full AOM conformance remain separately qualified stages.

CI also exposed existing locked-package security advisories. The branch updates the affected Guzzle/PSR-7, MCP SDK and YAML dependencies without disabling the audit. MCP SDK 0.9 token context is forwarded by the request-error correlation adapter, and the direct schema-validator test uses a JSON object for an empty argument object. This dependency change does not alter the raw OPT fixtures.

Some bundled source examples have incomplete secondary translations. Procedure and Problem/diagnosis have missing codes in several translations; the original Encounter/Blood Pressure assembly also has incomplete secondary-language coverage across components. Source files remain byte-for-byte unchanged. `tests/fixtures/engine/original-example-compliance.json` pins their source hashes and exact outstanding gaps. The real MCP smoke verifies primary-language compilation and independently validates the generated OPTs while retaining `design_compliance=OPEN_FINDINGS`. These examples are not qualified multilingual or clinical models.

The runtime Guava dependency is pinned to 33.7.2-jre after the dependency audit identified GHSA-xxph-c9ww-hj94. Both engine suites and the runtime SBOM audit are rerun. The exclusion input now excludes the optional CLUSTER itself, preserving a valid parent ITEM_TREE; it does not manufacture an empty mandatory cluster. Exact synthetic inputs remain recorded separately from untouched generated OPT output.

## Primary-language compilation and translation warnings

Compilation requires complete term text and descriptions in the template's primary language, derived from its root archetype. Missing secondary translations do not block an otherwise valid primary-language OPT. The compiler preserves original source bytes and all available ontology languages; it neither invents translations nor replaces missing translations with primary-language text. Each secondary gap is reported with its archetype, language, code and missing fields. Technical compilation can succeed while `multilingual_terms` and `design_compliance` remain `OPEN_FINDINGS`; that is not multilingual qualification or clinical approval. Missing primary-language definitions still reject compilation without an OPT.

Existing source-hash fixtures remain unchanged. The real MCP examples check successful primary-language compilation, independent OPT validation and the same exact outstanding secondary gaps.
