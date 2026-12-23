param(
    [ValidateSet('Install','Set','Remove','Status')][string]$Action='Status',
    [string]$BaseUrl
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'WikiSmm'
$key = 'HKCU:\Software\Classes\wiki-smm'
$settings = Join-Path $dir 'settings.json'
$files = 'map-uri.ts','resolve-link.mts','open-link.ps1'
$owner = 'URL:WikiSmm (mind-map/web/local)'
$exists = Test-Path -LiteralPath $key
if ($exists) {
    if ((Get-Item -LiteralPath $key).GetValue('') -ne $owner) {
        throw 'wiki-smm is already owned by another application'
    }
} elseif ($Action -ne 'Install') {
    throw 'Install the wiki-smm handler for this user first'
} elseif ((Test-Path -LiteralPath 'Registry::HKEY_CLASSES_ROOT\wiki-smm') -or (Test-Path -LiteralPath $dir)) {
    throw 'Refusing to overwrite an existing protocol or WikiSmm directory'
}
if ($Action -eq 'Remove') {
    Remove-Item -LiteralPath $key -Recurse
    foreach ($file in ($files + 'settings.json')) {
        $path = Join-Path $dir $file
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
    }
    if ((Test-Path -LiteralPath $dir) -and !(Get-ChildItem -LiteralPath $dir -Force)) {
        Remove-Item -LiteralPath $dir
    }
    return
}
if ($Action -ne 'Status') {
    if (!$BaseUrl) { throw 'Specify the trusted service with -BaseUrl' }
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $base = & $node (Join-Path $PSScriptRoot 'resolve-link.mts') --base $BaseUrl
    if ($LASTEXITCODE -ne 0 -or !$base) { throw 'Invalid service URL' }
    if ($Action -eq 'Install') {
        New-Item -Path $dir -ItemType Directory -Force | Out-Null
        foreach ($file in $files) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $dir
        }
        $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $entry = Join-Path $dir 'open-link.ps1'
        $command = '"{0}" -NoProfile -NonInteractive -WindowStyle Hidden -File "{1}" "{2}" "%1"' -f $shell,$entry,$node
        if (!$exists) { New-Item -Path "$key\shell\open\command" -Force | Out-Null }
        Set-Item -LiteralPath $key -Value $owner
        New-ItemProperty -LiteralPath $key -Name 'URL Protocol' -PropertyType String -Value '' -Force | Out-Null
        Set-Item -LiteralPath "$key\shell\open\command" -Value $command
    }
    [IO.File]::WriteAllText($settings, (@{baseUrl=$base} | ConvertTo-Json))
}
Get-Content -LiteralPath $settings -Encoding UTF8
