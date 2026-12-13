# ASP.NET Core service migration

The primary application service is C# on ASP.NET Core / .NET 10. The independent Java compilation engine and Node browser service retain their existing roles. Production application images contain no PHP interpreter, PHP-FPM, Composer dependencies or PHP entrypoint.

The implementation is adapted from this owner's C# modeller at the source revision recorded in `dotnet/MIGRATION_SOURCE.json`. This repository remains the openEHR Modelling Assistant with its own releases, configuration, deployment identities and source tree. No cross-repository runtime dependency is introduced.

## Public interface

`dotnet/Modeller.Mcp` serves `/mcp`, `/health`, `/health/status`, `/ready`, protected-resource metadata and the existing browser API routes. It also accepts `--stdio` or `--transport=stdio`. Caddy forwards HTTP to port 9000. The assistant's captured contract has 83 tools, 14 prompts, 91 resources and three resource templates; the FHIR product's additional MCP tools are not advertised. Contract capture came from the existing assistant service at commit `3f4d6d3cd27ac28b08770f96070fe92e213a7422`.

The C# application implements repository access, authentication, browser assertions, governance, terminology, model authoring and the engine/CDR adapters. Existing environment variable names, database credentials, mounted storage and identity settings are retained. The storage entrypoint is now `dotnet Modeller.Mcp.dll storage cutover`. Its PostgreSQL integration is for internal governance metadata; it does not change any connected CDR's database.

## Scope and qualification

The user requested implementation immediately and deferred broader validation. Current gates cover compilation, startup, HTTP and stdio catalogue/schema preservation, all advertised resources and prompts, resource completion, configured request limits and unauthenticated HTTP rejection. Synthetic service checks exercise project persistence, stale-write rejection, terminology catalogues, binding plans, requirement traceability and governance evidence. The C# model CLI is checked against an actual PHP-produced snapshot. Internal PostgreSQL checks verify byte-preserving audit import, idempotency, conflicts and restart persistence. Hosted CI repeats service/CLI checks using the production image.

These checks are basic migration evidence. They are not security certification, full behaviour parity, engine/CDR conformance, data-migration qualification or clinical approval. Existing historical PHP test results must not be reported as C# test results. Broader adapter, authorization, encrypted CDR-state compatibility, repository-provider and template/OPT conformance qualification remains separate from these bounded migration checks. Passing technical migration checks must not close those findings or imply clinical approval. Traceability entries are marked partial accordingly.

The PHP implementation is retained in `legacy/php` for comparison and history. It is excluded from Docker build context and has no executable fallback path. Deployment continues to use the existing Dev-first immutable-image pipeline and preserved accounts, storage and settings. It performs authenticated service/engine smoke before promotion; exact delivery results are retained by the pipeline.

## Development

Use SDK 10.0.404 from `dotnet/global.json`. The production ASP.NET Core runtime is independently pinned to patch 10.0.16. Restore and build:

```sh
dotnet restore dotnet/Modeller.Mcp --locked-mode -p:NuGetAudit=false
dotnet build dotnet/Modeller.Mcp -c Release --no-restore
python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll
```

The audit flag above follows the explicitly limited migration validation scope; dependency/security qualification remains separate. SDK containers may compile source on the development host. Managed application container images are built on hosted CI, not on managed development or production hosts.

`VERSION` is the release version source. No release version has been bumped as part of this migration. `make spec-check` checks the current C# traceability index without executing PHP.

## Native model administration

The former `model.php` commands are now part of the C# service:

```sh
docker compose exec -T app dotnet Modeller.Mcp.dll model projects
docker compose exec -T app dotnet Modeller.Mcp.dll model create example "Example project"
docker compose exec -T app dotnet Modeller.Mcp.dll model save example requirements/rules.md /tmp/rules.md
docker compose exec -T app dotnet Modeller.Mcp.dll model history example requirements/rules.md
```

The CLI uses the published tool schemas, repository implementation and write policy. OIDC deployments require authenticated HTTP instead of this offline CLI. No credentials are accepted as command arguments.

## Compatibility and open findings

A frozen synthetic snapshot produced by the actual previous PHP runtime is under `tests/fixtures/migration/`, with producer and input hashes. Reads leave the file untouched. Empty PHP metadata maps (`[]`) are represented as empty objects when loaded; revisions, content, content hashes and non-empty metadata are retained. The local reverse-read check also verified that the PHP reference reader can read a C# amendment. This bounded fixture does not establish compatibility of every stored-data variant.

Verified ledger events retain `VERIFIED` and their historical validation/eligibility fields; current model references use `CURRENT`. An agent's review request cannot be used as evidence of a human review. Source-model compliance and clinical approval remain independent.

The optional shared Redis model-cache adapter is not active in this C# runtime. Source repositories remain authoritative, and `/ready` reports `MODEL_CACHE_NOT_ACTIVE` if a shared cache driver is configured. This is an open performance feature, not a successful cache-conformance result. Existing cache configuration is retained for rollback compatibility. PostgreSQL governance storage is independent and is used when configured.

The former PHP-only engine/CDR/SharePoint shell probes are archived alongside the PHP source. The current protocol and internal-storage entrypoints select C# checks explicitly. Historical PHP reports remain pinned to their original source revisions.

The application image preserves the PHP service’s UID/GID `82:82`, with an explicit system account and home directory for Git/SSH. It does not recursively change existing mounted data or credential ownership. Hosted packaging checks exercise a private `0700` Git directory owned by UID 82 using the image’s default user. The browser, compiler and ingress keep their own identities.
