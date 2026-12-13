# ASP.NET Core service migration

The primary application service is C# on ASP.NET Core / .NET 10. The independent Java compilation engine and Node browser service retain their existing roles. Production application images contain no PHP interpreter, PHP-FPM, Composer dependencies or PHP entrypoint.

The implementation is adapted from this owner's C# modeller at the source revision recorded in `dotnet/MIGRATION_SOURCE.json`. This repository remains the openEHR Modelling Assistant with its own releases, configuration, deployment identities and source tree. No cross-repository runtime dependency is introduced.

## Public interface

`dotnet/Modeller.Mcp` serves `/mcp`, `/health`, `/health/status`, `/ready`, protected-resource metadata and the existing browser API routes. It also accepts `--stdio` or `--transport=stdio`. Caddy forwards HTTP to port 9000. The assistant's captured contract has 83 tools, 14 prompts, 91 resources and three resource templates; the FHIR product's additional MCP tools are not advertised. Contract capture came from the existing assistant service at commit `3f4d6d3cd27ac28b08770f96070fe92e213a7422`.

The C# application implements repository access, authentication, browser assertions, governance, terminology, model authoring and the engine/CDR adapters. Existing environment variable names, database credentials, mounted storage and identity settings are retained. The storage entrypoint is now `dotnet Modeller.Mcp.dll storage cutover`. Its PostgreSQL integration is for internal governance metadata; it does not change any connected CDR's database.

## Scope and qualification

The user requested implementation immediately and deferred broader validation. Current gates cover compilation, startup, HTTP and stdio catalogue/schema preservation, a guide search/read, terminology resource retrieval, one prompt and unauthenticated HTTP rejection. Hosted CI additionally builds the production image and repeats the basic smoke using that image.

These checks are basic migration evidence. They are not security certification, full behaviour parity, engine/CDR conformance, data-migration qualification or clinical approval. Existing historical PHP test results must not be reported as C# test results. Broader adapter, governance, repository, authorization, completion-provider, persisted-data compatibility and template/OPT acceptance remain to be qualified before production cutover. Traceability entries are marked partial accordingly.

The PHP implementation is retained in `legacy/php` for comparison and history. It is excluded from Docker build context and has no executable fallback path. Existing deployment volumes, accounts and settings have not been modified by this migration branch.

## Development

Use SDK 10.0.404 from `dotnet/global.json`. The production ASP.NET Core runtime is independently pinned to patch 10.0.16. Restore and build:

```sh
dotnet restore dotnet/Modeller.Mcp --locked-mode -p:NuGetAudit=false
dotnet build dotnet/Modeller.Mcp -c Release --no-restore
python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll
```

The audit flag above follows the explicitly limited migration validation scope; dependency/security qualification remains separate. SDK containers may compile source on the development host. Managed application container images are built on hosted CI, not on managed development or production hosts.

`VERSION` is the release version source. No release version has been bumped as part of this migration. `make spec-check` checks the current C# traceability index without executing PHP.
