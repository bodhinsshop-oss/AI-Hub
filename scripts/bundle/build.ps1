[CmdletBinding()]
param(
    [string]$HubInstaller,
    [string]$PickerInstaller,
    [string]$Output,
    [string]$Makensis,
    [switch]$TestProcessNames
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
if (-not $HubInstaller) { $HubInstaller = Join-Path $repo 'release/Windows/AI-Hub-Setup.exe' }
if (-not $PickerInstaller) { $PickerInstaller = Join-Path $repo '../Auto AI Picker/release/Auto-AI-Picker-Setup.exe' }
if (-not $Output) { $Output = Join-Path $repo 'release/Windows/AI-Bundle-Setup.exe' }

$hub = (Resolve-Path -LiteralPath $HubInstaller).Path
$picker = (Resolve-Path -LiteralPath $PickerInstaller).Path
foreach ($installer in @($hub, $picker)) {
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
        throw "Installer is not a file: $installer"
    }
}

if (-not $Makensis) {
    $cache = Join-Path $env:LOCALAPPDATA 'electron-builder/Cache/nsis-3.0.4.1'
    $Makensis = Get-ChildItem -LiteralPath $cache -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'makensis.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
    if (-not $Makensis) { throw "NSIS 3.0.4.1 not found under $cache. Pass its makensis.exe path with -Makensis." }
}
$compiler = (Resolve-Path -LiteralPath $Makensis).Path
$outFile = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (($outFile -eq $hub) -or ($outFile -eq $picker)) {
    throw 'Bundle output must differ from both input installers.'
}
if ($TestProcessNames) {
    $testPrefix = (Join-Path $repo '.test-artifacts') + [System.IO.Path]::DirectorySeparatorChar
    foreach ($file in @($hub, $picker, $outFile)) {
        if (-not $file.StartsWith($testPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw 'Test process names require inputs and output under .test-artifacts.'
        }
    }
}
$outDir = [System.IO.Path]::GetDirectoryName($outFile)
[System.IO.Directory]::CreateDirectory($outDir) | Out-Null

# Pass only one argument per NSIS define. Build to a staging name so a failed
# build cannot replace an existing bundle.
$staging = Join-Path $outDir ('.bundle-' + [guid]::NewGuid().ToString('N') + '.exe')
try {
    $source = Join-Path $PSScriptRoot 'bundle.nsi'
    $compilerArgs = @('/V2', "/DHUB_INSTALLER=$hub", "/DPICKER_INSTALLER=$picker", "/DBUNDLE_OUTPUT=$staging")
    if ($TestProcessNames) { $compilerArgs += '/DTEST_PROCESS_NAMES' }
    & $compiler @compilerArgs $source
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $staging -PathType Leaf)) {
        throw "NSIS bundle build failed (exit $LASTEXITCODE)."
    }
    [System.IO.File]::Move($staging, $outFile, $true)
    Get-Item -LiteralPath $outFile
} finally {
    if (Test-Path -LiteralPath $staging -PathType Leaf) { Remove-Item -LiteralPath $staging }
}
