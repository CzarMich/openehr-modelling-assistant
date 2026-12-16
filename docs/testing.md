# Testing

Current migration checks compile and publish `dotnet/Modeller.Mcp`, preserve the assistant's catalogue and tool input/output schemas, exercise basic HTTP and stdio retrieval, and reject unauthenticated HTTP requests. Run:

```sh
dotnet build dotnet/Modeller.Mcp -c Release
python3 scripts/test-dotnet-migration.py --dll dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll
python3 scripts/spec-check.py
python3 scripts/spec-check-test.py
python3 scripts/test-image-delivery.py
```

Hosted CI builds the primary production image, verifies that PHP and its entrypoint are absent, and repeats the basic smoke against the image. Existing Node browser checks remain in CI. Managed application image builds stay off development and production servers.

The owner deferred broader validation. Authentication/authorization attack cases, repository adapters, additional stored-data variants and repository providers, external engine/CDR interactions and full template/OPT conformance remain pending. See [migration scope](DOTNET_MIGRATION.md). Imported C# tests and archived PHP tests are not evidence of qualification unless explicitly run against this product and recorded with its revision and actual inputs. The former PHP testing instructions are preserved under `legacy/php/docs/testing.md`.

Keep historical compiler and AMCDR acceptance reports with their exact producing source revisions. They do not automatically qualify a new application runtime. Never report technical test success as clinical approval.

Migration-specific gates additionally cover resource autocomplete, the native model CLI, actual PHP-produced snapshot reads/amendments, protected ledger-evidence classification and internal PostgreSQL audit migration. These are bounded synthetic checks; full clinical/CDR conformance remains deferred. Shared model caching is inactive and reported as an open finding, not a test pass.

The native studio gateway is exercised by scripts/test-studio-ingress.py with the pinned Caddy image. It starts the prebuilt gateway with synthetic echo upstreams and verifies application/browser routing, unchanged body hashes, separate studio/model body limits, unrelated-route refusals and a native operation lasting beyond the ordinary 30-second browser timeout. Signed C#/native service acceptance remains in dotnet/tests/studio-contracts.py.
