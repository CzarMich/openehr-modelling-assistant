# OET export validation

Generated OET uses the published openEHR template namespace. A description details block includes purpose, use and misuse in schema order, including empty use/misuse elements when the author supplied no text. Do not invent clinical scope to fill these fields. OET original_author is a key/value item dictionary; OPT original_author uses id attributes. Preserve that distinction.

The pinned, unmodified upstream schema is bundled under resources/schemas/oet with Apache-2.0 licensing and exact source/hash provenance. Validation never downloads schemas or resolves external entities. Both the C# format=oet document validator and Java compiler validate against this schema. Generic format=xml checks well-formedness only.

The authoring tool refuses an internally schema-invalid export. Input placement max=* is emitted as the OET integer sentinel -1; compiled OPT uses upper_unbounded, never a negative upper bound. Source schema errors carry an element or line location and a reason. The repository package gate compiles exact source and dependency bytes before any write and surfaces bounded error diagnostics.

Published schema validity, the bounded native compilation profile, and actual tools.openehr.org/designer import are separate results. Package evidence retains the schema result and marks archetypeDesignerImport NOT_EXECUTED until the target importer has actually been exercised. Neither result is clinical approval or complete AOM qualification. Missing secondary translations retain their existing nonblocking findings when primary-language terms are complete.

When repairing older exports, compare generated OPT constraints before replacing them. An omitted placement maximum interpreted differently by compiler versions can change accepted compositions. Resolve the intended occurrences explicitly; do not silently widen or tighten them. Preserve IDs, source archetypes, user constraints and provenance, and regenerate dependent outputs and hashes together.

Verification:
- engine Maven tests include exact faulty public exports as immutable negative fixtures with source hashes.
- dotnet/tests/oet-contracts.py checks real MCP generation, missing metadata diagnostics and standard unbounded serialization.
- chat package tests cover the pre-write compile gate and diagnostics.
- The target Designer remains a separate interoperability check; absence of browser access must be reported.
