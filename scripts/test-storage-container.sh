#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
# Uses an explicitly selected hosted image, or the compiled C# service with the SDK.
# All databases/volumes are synthetic, disposable and owned by this fixture.
exec python3 "$root/dotnet/tests/storage-contracts.py" "$@"
