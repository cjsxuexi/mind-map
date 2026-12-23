$ErrorActionPreference='Stop'
$webPid = [int](Get-Content -LiteralPath (Join-Path $PSScriptRoot '.run/pid.txt'))
$svc = Get-CimInstance Win32_Process -Filter "ProcessId=$webPid"
$expected = Join-Path $PSScriptRoot 'serve.cjs'
if ($svc.Name -ne 'node.exe' -or !$svc.CommandLine.Contains($expected)) { throw 'No matching local map service' }
Stop-Process -Id $webPid
