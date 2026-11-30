$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'scripts/hcloud-verify.mjs') @args
exit $LASTEXITCODE
