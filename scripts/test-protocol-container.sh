#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
# Select --image HOSTED_IMAGE or --dll COMPILED_DLL. This is migration acceptance,
# not the deferred official/full MCP conformance suite.
exec python3 "$root/scripts/test-dotnet-migration.py" "$@"
