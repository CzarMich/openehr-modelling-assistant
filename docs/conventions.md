# Coding and MCP conventions

Application code is C# under `dotnet/`, using the `Modeller.*` namespaces and the pinned .NET 10 SDK. Enable nullable references and treat compiler warnings as errors. Keep application/domain work separate from MCP transport and authenticated browser routing. Use explicit cancellation, bounded input and safe error codes at external boundaries.

The assistant's public MCP descriptors are in `dotnet/contracts/modelling-baseline.json`. `Modeller.Mcp/ApplicationProtocol.cs` registers the catalogue and dispatches to `Modeller.Application/ModellingApplication.cs`. Update descriptors and implementation together. Retain the assistant product identity and resource URIs; do not import the other product's extra public tools merely because their supporting code is present.

The basic migration gate is described in [testing](testing.md). Full integration and conformance qualification is deferred. Do not equate imported code, an unchanged catalogue or a successful build with verified behavioural parity. Current traceability entries remain partial.

Use Markdown for documentation and guides. Existing resource attribution and the specification lookup policy in `AGENTS.md` remain binding. The archived PHP implementation, conventions and tests in `legacy/php` are historical reference, not instructions for current runtime development. The release version source is `VERSION`.
