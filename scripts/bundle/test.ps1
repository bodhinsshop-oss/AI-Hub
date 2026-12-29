[CmdletBinding()]
param([string]$Makensis)

$ErrorActionPreference = 'Stop'
$testRoot = Join-Path (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path '.test-artifacts/bundle test'
[System.IO.Directory]::CreateDirectory($testRoot) | Out-Null
if (-not $Makensis) {
    $cache = Join-Path $env:LOCALAPPDATA 'electron-builder/Cache/nsis-3.0.4.1'
    $Makensis = Get-ChildItem -LiteralPath $cache -Directory |
        ForEach-Object { Join-Path $_.FullName 'makensis.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
}
if (-not $Makensis) { throw 'Pass the NSIS compiler path with -Makensis.' }

$marker = Join-Path $testRoot 'install markers.txt'
$stubSource = Join-Path $PSScriptRoot 'test-stub.nsi'
$dummyHub = Join-Path $testRoot 'dummy AI-Hub-Setup.exe'
$dummyPicker = Join-Path $testRoot 'dummy Auto-AI-Picker-Setup.exe'
$bundle = Join-Path $testRoot 'dummy AI-Bundle-Setup.exe'

function Build-Dummy($Path, $Name, $Result, [switch]$HoldProcess) {
    $compilerArgs = @('/V2', "/DDUMMY_OUTPUT=$Path", "/DDUMMY_MARKER=$marker", "/DAPP_MARKER=$Name", "/DDUMMY_EXIT=$Result")
    if ($HoldProcess) { $compilerArgs += '/DHOLD_PROCESS' }
    & $Makensis @compilerArgs $stubSource
    if ($LASTEXITCODE -ne 0) { throw "Dummy installer build failed (exit $LASTEXITCODE)." }
}

function Assert-Bundle($ExpectedExit, $ExpectedMarker) {
    $process = Start-Process -FilePath $bundle -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode -ne $ExpectedExit) { throw "Expected exit $ExpectedExit, got $($process.ExitCode)." }
    $seen = (Get-Content -LiteralPath $marker) -join ','
    if ($seen -ne $ExpectedMarker) { throw "Expected marker '$ExpectedMarker', got '$seen'." }
}

function Build-TestBundle($HubExit, $PickerExit) {
    Build-Dummy $dummyHub 'hub' $HubExit
    Build-Dummy $dummyPicker 'picker' $PickerExit
    [System.IO.File]::WriteAllText($marker, '')
    & (Join-Path $PSScriptRoot 'build.ps1') -HubInstaller $dummyHub -PickerInstaller $dummyPicker -Output $bundle -Makensis $Makensis -TestProcessNames | Out-Null
}

Build-TestBundle 0 0
Assert-Bundle 0 'hub,picker'
Write-Output 'Success installed both stubs, in order, with silent current-user arguments.'
Build-TestBundle 7 0
Assert-Bundle 30 'hub'
Write-Output 'AI Hub failure skipped Auto AI Picker and returned exit 30.'
Build-TestBundle 0 9
Assert-Bundle 31 'hub,picker'
Write-Output 'Auto AI Picker failure after AI Hub success returned exit 31.'
Build-TestBundle 0 0
foreach ($name in 'Bundle Test Hub.exe', 'Bundle Test Picker.exe') {
    $appPath = Join-Path $testRoot $name
    Build-Dummy $appPath '' 0 -HoldProcess
    $running = Start-Process -FilePath $appPath -WindowStyle Hidden -PassThru
    try {
        Assert-Bundle 13 ''
    } finally {
        if (-not $running.HasExited) { Stop-Process -Id $running.Id }
    }
    Write-Output "A running $name blocked both installers before changes."
}
