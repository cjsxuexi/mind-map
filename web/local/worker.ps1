param([Parameter(Mandatory=$true)][string]$NodePath,[int]$Port)
$ErrorActionPreference='Stop'
$env:MAP_PORT=$Port
$log=Join-Path $PSScriptRoot '.run\web.log'
function Write-MapLog([string]$Message) {
    [IO.File]::AppendAllText($log,([DateTime]::UtcNow.ToString('o') + " worker $PID " + $Message + [Environment]::NewLine))
}
# On-demand tasks may not restart after an unsuccessful exit. Watch Node here.
# Stop-ScheduledTask ends this worker and its child together.
$failures = 0
while ($true) {
    $started = [DateTime]::UtcNow
    try {
        Write-MapLog "starting port $Port"
        & $NodePath (Join-Path $PSScriptRoot 'serve.cjs')
        Write-MapLog "node exited with code $LASTEXITCODE"
    } catch {
        Write-MapLog $_.Exception.Message
    }
    if (([DateTime]::UtcNow - $started).TotalSeconds -ge 60) { $failures = 0 }
    if (++$failures -gt 3) {
        Write-MapLog 'retry limit reached'
        exit 1
    }
    Write-MapLog "retry $failures in 3 seconds"
    Start-Sleep -Seconds 3
}
