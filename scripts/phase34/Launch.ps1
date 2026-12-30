$ErrorActionPreference='Stop'
$env:EMS_ENV_FILE=Join-Path $env:LOCALAPPDATA 'EMS Agent\agent.env'
$env:EMS_DATA_DIR=Join-Path $env:LOCALAPPDATA 'EMS Agent\V2'
$env:NODE_ENV='production'
$env:EMS_MSI_LAUNCH='1'
$env:EMS_MSI_PIN=(Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\EMS' -Name PublisherThumbprint -ErrorAction SilentlyContinue).PublisherThumbprint
$env:EMS_FAILED_PACKAGE=$null
if (!(Test-Path -LiteralPath $env:EMS_ENV_FILE)) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show('Ask IT to provision your EMS agent configuration before starting.','EMS Agent')
    exit 1
}
while ($true) {
    $agent=Start-Process -FilePath "$PSScriptRoot\node.exe" -ArgumentList 'index.js' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -Wait -PassThru
    if ($agent.ExitCode -ne 34) {exit $agent.ExitCode}
    try {
        $file=Join-Path $env:EMS_DATA_DIR 'update-request.json'
        $request=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
        Remove-Item -LiteralPath $file
        $env:EMS_FAILED_PACKAGE="$($request.sha256):$($request.revision)"
        if ($request.sha256 -notmatch '^[a-f0-9]{64}$' -or [Math]::Abs([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-[long]$request.at) -gt 60000) {throw 'Invalid request'}
        $msi=Join-Path $env:ProgramData "EMS\Packages\$($request.sha256).msi"
        & "$PSScriptRoot\Verify.ps1" -Package $msi -Version $request.version -Digest $request.sha256 -Publisher $env:EMS_MSI_PIN -Action Install
        $env:EMS_FAILED_PACKAGE=$null
    } catch { Write-Warning 'EMS update rejected or failed. Restarting installed version.' }
}
