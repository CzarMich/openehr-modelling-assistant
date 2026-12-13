# AGENTS.md

Instructions for AI coding agents working in the **openEHR Modelling Assistant** repository.

## Autonomous execution

Follow the user's [Autonomous Execution Policy](docs/AUTONOMOUS_EXECUTION_POLICY.md). Routine implementation, testing, debugging, configuration, documentation, commits, pushes, CI monitoring and deployment recovery are already authorized. Continue through the user's entire objective without routine permission questions. Preserve user work and data; investigate safely before escalating a genuine external-access or irreversible-action blocker. Higher-priority environment security controls still apply.

User-facing documentation and UI use **terminology server**, **server**, and **CDR**, without deployment-specific product names. Keep exact technical identifiers only where needed for reproducible setup.

## Ownership and third-party material

The current product is maintained by Michael Anywar.
Keep the project under the MIT License. Use `Copyright © 2026 Michael Anywar.`
only for his original material. See [LICENSE](LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Preserve upstream notices, source-model credits, dependency metadata and historical
commits; do not add blanket ownership headers to inherited or mixed files.

## Project Overview

- C# / ASP.NET Core .NET 10 MCP application in `dotnet/Modeller.Mcp`, preserving the assistant contract in `dotnet/contracts/modelling-baseline.json`. Java compilation and Node browser services remain separate.
- Read `docs/DOTNET_MIGRATION.md`: broader validation is explicitly deferred by the owner; do not claim historical PHP or source-product tests qualify this runtime.

## Documentation map

This repo follows a lightweight **Specification-Driven Development** paradigm. The spec set under [`docs/`](docs/README.md) is the source of truth; AGENTS.md is the rules layer that links into it. Keep detail in the owning doc and point to it.

| Document | Owns |
|----------|------|
| [`docs/requirements.md`](docs/requirements.md) | `REQ-#` functional and non-functional requirements (the *what*) |
| [`docs/architecture.md`](docs/architecture.md) | Components mapped to requirements (the *how*) |
| [`docs/decisions/`](docs/decisions/README.md) | Architecture Decision Records (the *why*) |
| [`docs/traceability.md`](docs/traceability.md) | REQ, code, test, ADR matrix; the machine-checked source is [`docs/traceability.yaml`](docs/traceability.yaml), validated by `make spec-check` ([ADR-0006](docs/decisions/0006-machine-checked-traceability.md)); SDD settings in [`docs/.sdd.yaml`](docs/.sdd.yaml) |
| [`docs/conventions.md`](docs/conventions.md) | **Canonical** coding and MCP authoring conventions: C# namespaces, tools, prompts (incl. the prompt policy split), resources, completion providers |
| [`docs/development.md`](docs/development.md) | Docker dev environment, services, transports, env vars, discovery cache, Makefile targets |
| [`docs/testing.md`](docs/testing.md) | Migration checks, browser tests, deferred conformance, drift gate |
| [`docs/install.md`](docs/install.md) | Independent and local setup, MCP client configurations (user-facing) |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | PR checklist, branch naming, release housekeeping |

## Domain Context

### Looking up openEHR specification content

When authoring or editing guides, prompts, BMM JSON, terminology, AQL grammar, or anything that must track the upstream openEHR standards, **do not guess or rely on training memory**. Retrieve from `specifications.openehr.org`, cheapest representation first: `llms.txt` index, then `.md` twin, then structured `/api/*.json`, then HTML. The Markdown twin omits per-class attribute/function/invariant tables; use `type_specification_get` (BMM-backed) or the HTML page for those. Track the `development` branch, not `latest`.

Full policy and failure modes: the [`spec-lookup` how-to](resources/guides/howto/spec-lookup.md) (`guide_get(category="howto", name="spec-lookup")`; also in `resources/server-instructions.md`) and [ADR-0005](docs/decisions/0005-spec-aligned-content-retrieval.md).

### Guides and specification alignment

- Guides under `resources/guides/` and prompts that describe a standard (e.g. AQL) must stay aligned with the authoritative spec and any formal grammar in the repo. Avoid duplicate or misplaced paragraphs in guide files.
- **Archetypes/templates**: guides under `resources/guides/archetypes/` and `resources/guides/templates/` stay consistent with openEHR modelling docs and the project's ADL/OET conventions.
- **Simplified Formats**: guides under `resources/guides/simplified_formats/` (Flat and Structured JSON; Web Template field identifiers, ctx, pipe suffixes, underscore prefix) must align with the openEHR **ITS Simplified Formats** specification, retrieved per the spec-lookup policy above, not from memory.
- **Authoring conventions and templates**: guide Markdown style, spec-digest rules, and the copy-ready digest skeleton live under [`legacy/php/src/templates/`](legacy/php/src/templates/README.md). Start there before adding or modifying a guide.

### Clinical modelling and governance

When adding or changing guidance on archetypes, templates, or clinical modelling, uphold: **two-level modelling** (RM vs archetype/template); **single-concept archetypes**; **no workflow/UI in archetypes** (those belong in templates or apps); **reusability and semantic correctness** over app-specific convenience; **CKM and spec alignment**.

## Repository Layout and Development

- `dotnet/Modeller.Mcp`: MCP HTTP/stdio host and authenticated browser API.
- `dotnet/Modeller.Application`: authoring, repository, governance and integration implementations; `Modeller.Core`, `Modeller.Database` and `Modeller.Operational` provide supporting components.
- `resources`, `public/chat`, `chat`, `engine`: existing modelling material, browser and Java compiler.
- `legacy/php`: archived source and historical tests only; excluded from runtime images. No PHP commands are current development steps.
- `VERSION`: single application release version source.

Build using SDK `dotnet/global.json`: `dotnet build dotnet/Modeller.Mcp -c Release`. Basic migration check: `python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll`. Traceability: `python3 scripts/spec-check.py` (JSON-compatible YAML index). Broader integration/security/conformance qualification remains pending in `docs/DOTNET_MIGRATION.md`.

### CHANGELOG style

Keep `## [Unreleased]` entries **short and high-level**: one-line bullets naming the artefact class and scope. Do not enumerate individual files, classes, or audit details (those belong in commit messages and PR bodies). Aim for one sentence with at most one short parenthetical example list; match the terseness of the `0.19.0`-and-earlier entries; no stacked enumerations or multi-clause bullets.

### Commit Messages

Use natural, descriptive commit and pull request titles in plain language. Start with a clear action, such as "Migrate the assistant service to ASP.NET Core" or "Preserve existing Git storage permissions". Do not use Conventional Commit prefixes or scope labels such as `feat(...)`, `fix(...)`, `docs(...)`, `doc(...)`, `chore:`, or similar forms.

### Versioning

- SemVer; `VERSION` is the single source, history is in `CHANGELOG.md`. Never restate the current version here.
- Tags may be **`X.Y.Z`** or **`vX.Y.Z`**; their numeric version must match `VERSION`. Each has a GitHub release titled with the original tag name. Pushing a matching version tag runs `release.yml`, which publishes already delivered container digests and packaged release assets.
- Release housekeeping (README version badge) is in [`CONTRIBUTING.md`](CONTRIBUTING.md#branching-and-versioning).

### Branching

Feature branches off `main` plus pull requests (naming in [`CONTRIBUTING.md`](CONTRIBUTING.md#branching-and-versioning)). CI (`pr-validation.yml`) validates pull requests and main/feature/fix pushes. Main delivery runs only after its validation succeeds. After a push run `scripts/watch-ci.sh <full-sha>` and resolve every failed workflow before reporting completion.

## Gotchas

- **Discovery cache:** after changing a capability, verify the captured catalogue and explicit C# host registration. Detail in [`docs/development.md`](docs/development.md#gotcha-mcp-discovery-cache).
- **DNS rebinding:** the `streamable-http` transport (SDK 0.6 and later) accepts only hosts in `MCP_ALLOWED_HOSTS` (loopback by default); set it to the reverse-proxy host / public domain when deployed behind a proxy.

## Learned User Preferences

- When updating guides under `resources/guides/`, prefer substantive improvements that add value; avoid trivial or small changes that do not improve the guidelines.
- Guide content is consumed by AI agents: keep it short, concise, and scannable.
- Do not flag or recommend `APP_VERSION` bumps during code-review tasks: version bumping is a manual action the maintainer invokes explicitly; leave it out of review findings.

## Learned Workspace Facts

- Application code is C#. Host orchestration and dependency-free checks can use Bash/Python. Keep obsolete PHP guidance confined to archived material.

## Managed delivery

[Automated delivery](docs/AUTOMATED_DELIVERY.md) builds all five component packages on GitHub-hosted runners after exact main validation. Dev and production deploy immutable digests with preserved project names, volumes, credentials and identity issuers. Keep image builds off both managed hosts. Host orchestration uses Bash/Python; application execution uses the packaged C# runtime; offline delivery boundaries must pass when changing this path. Version tags publish already delivered images and a GitHub release; version selection remains explicit maintainer work.
