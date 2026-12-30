param([string]$File)
$ErrorActionPreference='Stop'
if ($env:EMS_SIGN_THUMBPRINT -notmatch '^[0-9a-f]{40}$' -or $env:EMS_TIMESTAMP_URL -notmatch '^https://') {throw 'Signing settings required'}
$cert=Get-Item -LiteralPath ("Cert:\CurrentUser\My\"+$env:EMS_SIGN_THUMBPRINT)
$result=Set-AuthenticodeSignature -FilePath $File -Certificate $cert -HashAlgorithm SHA256 -TimestampServer $env:EMS_TIMESTAMP_URL
if ($result.Status -ne 'Valid') {throw 'Script signing failed'}
