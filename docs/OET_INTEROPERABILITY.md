# OET export validation

Generated OET uses the published openEHR template namespace. A description details block includes purpose, use and misuse in schema order, including empty use/misuse elements when the author supplied no text. Do not invent clinical scope to fill these fields. OET original_author is a key/value item dictionary; OPT original_author uses id attributes. Preserve that distinction.

The pinned, unmodified upstream schema is bundled under resources/schemas/oet with Apache-2.0 licensing and exact source/hash provenance. Validation never downloads schemas or resolves external entities. Both the C# format=oet document validator and Java compiler validate against this schema. Generic format=xml checks well-formedness only.

The authoring tool refuses an internally schema-invalid export. Input placement max=* omits the OET maximum, matching Designer default repeated-entry behaviour; compiled OPT uses upper_unbounded, never a negative upper bound. Legacy max=-1 inputs remain readable by the bounded native compiler. Source schema errors carry an element or line location and a reason. The repository package gate compiles exact source and dependency bytes before any write and surfaces bounded error diagnostics.

Published schema validity, the bounded native compilation profile, and actual tools.openehr.org/designer import are separate results. Package evidence retains the schema result and marks archetypeDesignerImport NOT_EXECUTED until the target importer has actually been exercised. Neither result is clinical approval or complete AOM qualification. Missing secondary translations retain their existing nonblocking findings when primary-language terms are complete.

When repairing older exports, compare generated OPT constraints before replacing them. An omitted placement maximum interpreted differently by compiler versions can change accepted compositions. Resolve the intended occurrences explicitly; do not silently widen or tighten them. Preserve IDs, source archetypes, user constraints and provenance, and regenerate dependent outputs and hashes together.

Verification:
- engine Maven tests include exact faulty public exports as immutable negative fixtures with source hashes.
- dotnet/tests/oet-contracts.py checks real MCP generation, missing metadata diagnostics and standard unbounded serialization.
- chat package tests cover the pre-write compile gate and diagnostics.
- The target Designer remains a separate interoperability check; absence of browser access must be reported.

## Repository-wide archetype identity

Designer resolves archetypes across the connected repository. Keep one canonical ADL file for each archetype identifier, including when several clinical project folders use it. Distinct copies with the same identifier can make Designer 1.25.17 fail with an uninformative NullPointerException. This was reproduced using the same OET before and after adding duplicate Encounter and Problem/Diagnosis sources; removing the duplicate sources restored opening.

The browser checks the entire immutable repository tree before authoring, reuses the existing exact source across folders, and reports duplicate paths before compilation or saving. Individual ADL saves and package writes reject another copy. Shared dependencies outside the selected project are read and pinned, never rewritten by a template save. Package manifests retain the compatibility project path and an explicit repository_path for shared sources, alongside exact SHA-256 and Git blob pins. Historical blob pins continue to recover original packages. A shared source upgrade requires review of its dependent templates.

Schema validation and compilation remain separate from actual Designer acceptance. The missing use/misuse metadata was independently invalid under the published schema; fixing that alone did not resolve the repository ambiguity.

Designer indexing compatibility: generated OETs declare xmlns:xsi directly on definition, matching the target importer's repository index behaviour. Moving only this declaration from the root to definition changed the schizophrenia OET from a red/incorrectly indexed template to a green OET in Designer 1.25.17; schema validity and clinical constraints were unchanged. This is a target compatibility requirement, not an XML Schema rule.
