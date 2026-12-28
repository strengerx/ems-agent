# Use the pinned toolchain without changing the system-wide Node installation.
param(
    [ValidateSet('install', 'dev', 'test', 'build', 'check', 'audit', 'baseline', 'performance', 'soak')]
    [string]$Task = 'test'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root '.nvmrc') -Raw).Trim()
$tools = Join-Path $root '.tools'
$runtime = Join-Path $tools 'node_modules/node-win-x64/bin/node.exe'
$npm = Join-Path $tools 'node_modules/npm/bin/npm-cli.js'
$previousPath = $env:Path
$previousNpm = $env:npm_execpath
Push-Location $root
try {
    if (!(Test-Path -LiteralPath $runtime) -or !(Test-Path -LiteralPath $npm)) {
        npm.cmd install --prefix $tools --ignore-scripts --save-exact --no-audit --no-fund "node-win-x64@$version" npm@11.21.3
        if ($LASTEXITCODE) { throw 'Cannot install the local Windows toolchain' }
    }
    if ((& $runtime -v) -ne "v$version") { throw 'Local runtime does not match .nvmrc' }
    $env:Path = "$(Split-Path -Parent $runtime);$previousPath"
    $env:npm_execpath = $npm
    switch ($Task) {
        'install'  { & $runtime $npm ci }
        'dev' {
            Write-Host "EMS dev: Windows x64 Node $version (project-local)"
            # Choose the mode once. A file change must never switch a lab watcher
            # to the checkout's enrollment credentials.
            $legacy = @('agent.db','agent.db-wal','src/agent.db','src/agent.db-wal') |
                Where-Object { (Test-Path -LiteralPath $_) -and (Get-Item -LiteralPath $_).Length -gt 0 }
            if ($legacy) {
                & $runtime scripts/dev.mjs
            } else {
                & $runtime --watch index.js
            }
        }
        'test'     { & $runtime --test 'tests/*.test.js' }
        'build'    { & $runtime scripts/build.js }
        'check'    { & $runtime index.js --check }
        'audit'    { & $runtime $npm audit }
        'performance' { & $runtime scripts/phase11/run.mjs }
        'soak' { & $runtime scripts/phase11/run.mjs --realtime }
        'baseline' { & $runtime scripts/phase00/run.mjs }
    }
    $result = $LASTEXITCODE
} finally {
    $env:Path = $previousPath
    $env:npm_execpath = $previousNpm
    Pop-Location
}
exit $result
