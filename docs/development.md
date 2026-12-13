# Development

The application service uses ASP.NET Core / .NET 10. See [migration scope and commands](DOTNET_MIGRATION.md) for SDK requirements, basic verification and deferred qualification. Java compilation and Node browser services remain separate.

Use `dotnet build dotnet/Modeller.Mcp -c Release` to build the service and `python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll` for the basic synthetic HTTP/stdio check. `make spec-check` validates requirements and implementation paths.

Application image builds belong on hosted CI for managed environments. Local developer installations can use the existing Docker Compose configuration; the application now speaks HTTP to ingress. Copy `.env.example` to `.env` and configure the existing credentials and allowed hosts. Do not mount the source tree over the compiled `/app` directory. The private development overlay no longer does that.

The archived PHP source and historical tests in `legacy/php` are reference material. Composer and PHP are not current development prerequisites. No broad C# qualification is implied by archived test counts.
