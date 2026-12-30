param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$Digest,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][string]$Version,
    [ValidateSet('Verify','Install','Remove')][string]$Action='Verify'
)
$ErrorActionPreference='Stop'
if ($Digest -notmatch '^[a-f0-9]{64}$' -or $Publisher -notmatch '^[a-f0-9]{40}$' -or $Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release metadata' }
$file=Get-Item -LiteralPath $Package
if ($file.Extension -ne '.msi' -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Expected a regular MSI' }
$lock=[IO.File]::Open($file.FullName,'Open','Read','Read')
try {
    if ((Get-FileHash -InputStream $lock -Algorithm SHA256).Hash -ne $Digest) {throw 'Digest mismatch'}
    $auth=Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($auth.Status -ne 'Valid' -or $auth.SignerCertificate.Thumbprint -ne $Publisher) {throw 'Untrusted EMS publisher'}
    $installer=New-Object -ComObject WindowsInstaller.Installer
    $db=$installer.OpenDatabase($file.FullName,0)
    $view=$db.OpenView('SELECT `Property`, `Value` FROM `Property`')
    $view.Execute()
    $props=@{}
    while ($record=$view.Fetch()) {$props[$record.StringData(1)]=$record.StringData(2)}
    $view.Close()
    if ($props.UpgradeCode -ne '{2F0ABDFD-C4DF-4D9C-8A01-48E45E74A3D7}' -or $props.ProductVersion -ne $Version) {throw 'Wrong EMS family or version'}
    if ($Action -ne 'Verify') {
        $verb=if ($Action -eq 'Install') {'/i'} else {'/x'}
        $process=Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList @($verb,('"' + $file.FullName + '"'),'/qn','/norestart') -WindowStyle Hidden -PassThru -Wait
        if ($process.ExitCode -notin @(0,3010)) {throw "MSI failed: $($process.ExitCode)"}
        if ($process.ExitCode -eq 3010) {Write-Warning 'Restart required'}
    }
} finally {$lock.Dispose()}
