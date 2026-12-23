param(
  [ValidateSet('Start','Stop','Status','Remove')][string]$Action='Start',
  [ValidateRange(1024,65535)][int]$Port=18088
)
$ErrorActionPreference='Stop'
$name = "MindMap-Local-$Port"
$server = Join-Path $PSScriptRoot 'serve.cjs'
$worker = Join-Path $PSScriptRoot 'worker.ps1'
$owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$description = "Local mind-map preview for $owner at $server"
$task = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
if ($task -and ($task.Description -ne $description -or !$task.Actions[0].Arguments.Contains($worker))) {
    throw "Task name already in use: $name"
}
function Get-MapListener {
    $socket = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object { $_.Port -eq $Port -and $_.Address.ToString() -in '127.0.0.1','0.0.0.0','::' }
    if (!$socket) { return }
    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -eq '127.0.0.1' } | Select-Object -First 1
    if (!$listener) { throw "Address already in use: $Port" }
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($proc.Name -ne 'node.exe' -or !$proc.CommandLine.Contains($server)) {
        throw "Another application owns port $Port"
    }
    return $proc
}
if ($Action -eq 'Status') {
    if ($task) {
        $task | Select-Object TaskName,State
        Get-ScheduledTaskInfo -TaskName $name | Format-List LastRunTime,LastTaskResult
    }
    Get-MapListener | Select-Object ProcessId,ParentProcessId,CreationDate
    return
}
if ($Action -in 'Stop','Remove') {
    $old = Get-MapListener
    if ($task) { Stop-ScheduledTask -InputObject $task }
    if ($old) {
        Start-Sleep -Milliseconds 400
        $live = Get-MapListener
        if ($live -and $old.ProcessId -eq $live.ProcessId -and $old.CreationDate -eq $live.CreationDate) {
            Stop-Process -Id $live.ProcessId -ErrorAction Stop
        }
    }
    if ($Action -eq 'Remove' -and $task) { Unregister-ScheduledTask -InputObject $task -Confirm:$false }
    Write-Output "$Action $name"
    return
}
if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot '.run\app.js'))) { throw 'Run node build.cjs first' }
$existing = Get-MapListener
if ($existing -and (!$task -or $task.State -ne 'Running')) { throw 'Stop the standalone preview before starting scheduled mode' }
if (!$task) {
    $shell = Join-Path $PSHOME 'powershell.exe'
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $argsText = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -NodePath "{1}" -Port {2}' -f $worker,$node,$Port
    $entry = New-ScheduledTaskAction -Execute $shell -Argument $argsText -WorkingDirectory $PSScriptRoot
    $principal = New-ScheduledTaskPrincipal -UserId $owner -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    $task = Register-ScheduledTask -TaskPath '\' -TaskName $name -Action $entry -Settings $settings -Principal $principal -Description $description
}
if ($task.State -ne 'Running') { Start-ScheduledTask -InputObject $task }
for ($i=0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $proc = Get-MapListener
    if ($proc) {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 3
        if ($health.pid -eq $proc.ProcessId) {
            Write-Output "$name ready at http://127.0.0.1:$Port/ (PID $($proc.ProcessId))"
            return
        }
    }
}
throw "$name failed to start. Check .run\web.log and .\manage.ps1 Status"
