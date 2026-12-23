# Invoked only via -File. Do not pass a URI to -Command or a shell string.
$ErrorActionPreference = 'Stop'
if ($args.Count -ne 2 -or $args[1] -notlike 'wiki-smm://*') { exit 1 }
$url = & $args[0] (Join-Path $PSScriptRoot 'resolve-link.mts') $args[1]
if ($LASTEXITCODE -ne 0 -or $url -isnot [string] -or $url -notmatch '^https?://') { exit 1 }
[System.Diagnostics.Process]::Start($url) | Out-Null
