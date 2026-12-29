$ErrorActionPreference = 'Stop'
$runtime = Resolve-Path "$PSScriptRoot/../../.tools/node_modules/node-win-x64/bin/node.exe"
$ticket = Read-Host 'Device recovery ticket' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ticket)
try {
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) | & $runtime "$PSScriptRoot/recover.mjs"
    exit $LASTEXITCODE
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $ticket.Dispose()
}
