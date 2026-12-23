param([int]$Port=18088)
& (Join-Path $PSScriptRoot 'manage.ps1') -Action Stop -Port $Port
