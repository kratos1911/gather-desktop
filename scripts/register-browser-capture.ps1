[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$AppPath,
    [ValidateSet('Chrome', 'Edge', 'Both')]
    [string]$Browser = 'Both'
)

$ErrorActionPreference = 'Stop'
$app = Get-Item -LiteralPath $AppPath
if ($app.PSIsContainer -or $app.Name -notin @('gather-desktop.exe', 'Gather.exe')) {
    throw 'Select the Gather executable from the browser-capture build.'
}

$hostName = 'dev.gather.browser_capture'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Gather'
$manifestPath = Join-Path $directory "$hostName.json"
$manifest = [ordered]@{
    name = $hostName
    description = 'Gather for Windows browser capture'
    path = $app.FullName
    type = 'stdio'
    allowed_origins = @('chrome-extension://bifjcbcncmegbbaecepkgkmfeiebkbnd/')
}

New-Item -ItemType Directory -Path $directory -Force | Out-Null
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 3))
$locations = @()
if ($Browser -in @('Chrome', 'Both')) { $locations += 'Software\Google\Chrome\NativeMessagingHosts' }
if ($Browser -in @('Edge', 'Both')) { $locations += 'Software\Microsoft\Edge\NativeMessagingHosts' }
foreach ($location in $locations) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$location\$hostName")
    try { $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String) }
    finally { $key.Dispose() }
}
Write-Host "Registered Gather Browser Capture for $Browser."
