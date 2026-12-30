# Read-only inspection. Does not install or execute the MSI.
param([Parameter(Mandatory)][string]$Package)
$ErrorActionPreference='Stop'
$file=Get-Item -LiteralPath $Package
$installer=New-Object -ComObject WindowsInstaller.Installer
$db=$installer.OpenDatabase($file.FullName,0)
function Read-MsiColumn([string]$Query) {
    $view=$db.OpenView($Query)
    [void]$view.Execute()
    while ($record=$view.Fetch()) { $record.StringData(1) }
    [void]$view.Close()
}
$files=Read-MsiColumn 'SELECT `FileName` FROM `File`'
$links=Read-MsiColumn 'SELECT `Directory_` FROM `Shortcut`'
$family=Read-MsiColumn 'SELECT `Value` FROM `Property` WHERE `Property`=''UpgradeCode'''
if ($family -notcontains '{2F0ABDFD-C4DF-4D9C-8A01-48E45E74A3D7}') {throw 'Wrong upgrade code'}
foreach ($item in @('node.exe','index.js','Launch.ps1','Verify.ps1','better_sqlite3.node')) {
    if (!($files -match ('(^|\|)'+[regex]::Escape($item)+'$'))) { throw "Missing $item" }
}
if ($files -match '(^|\|)(\.env|agent\.env|agent\.db|participation\.dpapi|.*\.pfx)$') {throw 'Private file in payload'}
if ($links -notcontains 'ProgramMenuFolder' -or $links -notcontains 'StartupFolder') {throw 'Missing shortcuts'}
$sha=(Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash
foreach ($hash in @(('0'*64),$sha)) {
    try {
        & "$PSScriptRoot\Verify.ps1" -Package $file.FullName -Publisher ('0'*40) -Digest $hash -Version '2.1.0'
        throw 'Unexpected approval'
    } catch {
        $expected=if ($hash -eq $sha) {'Untrusted EMS publisher'} else {'Digest mismatch'}
        if ($_.Exception.Message -ne $expected) {throw}
    }
}
Write-Output "MSI files: $($files.Count); shortcuts: $($links.Count); wrong digest and untrusted signer rejected; SHA256 $sha"
