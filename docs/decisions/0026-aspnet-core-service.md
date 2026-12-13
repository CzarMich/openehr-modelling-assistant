# ADR-0026: Replace the PHP application service with ASP.NET Core

Status: Accepted. Bounded service-migration acceptance and the existing Dev-first delivery pipeline govern platform cutover; broader conformance remains separate.

The owner directed migration of the Modelling Assistant service to C# and deferred broader validation. Reuse the owner's existing .NET 10 implementation, adapted to this assistant's captured MCP contract and independent release/deployment identity. Preserve the Java compiler, Node browser and mounted application data.

The primary container runs ASP.NET Core over HTTP on port 9000. Caddy no longer uses FastCGI. Archived PHP code is outside the runtime image and is not a fallback. Build, minimal protocol/startup checks and packaging remain required; broader conformance, security and persisted-data compatibility must be recorded as pending, not inferred from the source application's or PHP implementation's historical results. See ../DOTNET_MIGRATION.md.
