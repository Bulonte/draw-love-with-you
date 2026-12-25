$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $repoRoot 'web\dist\index.html'
$assets = Join-Path $repoRoot 'web\dist\assets'
$outputExe = Join-Path $repoRoot 'artifacts\draw-love-with-you.exe'

if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) {
    throw 'Missing web/dist/index.html. Build the Vite frontend first. No EXE was generated.'
}
$html = Get-Content -LiteralPath $entry -Raw -Encoding UTF8
if ([string]::IsNullOrWhiteSpace($html) -or $html -match 'data-draw-love-placeholder') {
    throw 'Empty or placeholder web/dist/index.html. A real frontend build is required. No EXE was generated.'
}
if (-not (Test-Path -LiteralPath $assets -PathType Container) -or
    -not (Get-ChildItem -LiteralPath $assets -File -Recurse -Filter '*.js')) {
    throw 'Missing Vite JavaScript in web/dist/assets. Rebuild the frontend. No EXE was generated.'
}

$oldOS, $oldArch = $env:GOOS, $env:GOARCH
Push-Location $repoRoot
try {
    $env:GOOS = 'windows'
    $env:GOARCH = 'amd64'
    go test -tags production ./...
    if ($LASTEXITCODE -ne 0) { throw 'Go production tests failed.' }
    New-Item -ItemType Directory -Path (Split-Path $outputExe) -Force | Out-Null
    go build -tags production -trimpath -ldflags '-s -w -H=windowsgui' -o $outputExe ./cmd/launcher
    if ($LASTEXITCODE -ne 0) { throw 'Windows launcher build failed.' }
} finally {
    $env:GOOS, $env:GOARCH = $oldOS, $oldArch
    Pop-Location
}
Write-Host "Packaged: $outputExe"
