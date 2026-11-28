param([ValidateSet('build','native','installer')][string]$Action='build', [Parameter(Mandatory)][string]$SupportEmail)
$ErrorActionPreference='Stop'
if($SupportEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$'){throw 'A public support email is required.'}
$root=Split-Path -Parent $PSScriptRoot
$artifact=Join-Path $root 'output/public-trial'
$variables=@('VITE_GATHER_CONNECTED_PILOT','VITE_GATHER_PILOT_PUBLIC_KEY','VITE_GATHER_PUBLIC_TRIAL','VITE_GATHER_SUPPORT_EMAIL','CARGO_NET_OFFLINE','CARGO_TARGET_DIR')
$previous=@{}
foreach($name in $variables){$previous[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
try {
    $public=Get-Content -LiteralPath (Join-Path $root 'output/supabase/pilot-public.json') -Raw|ConvertFrom-Json
    if($public.project_ref -ne 'fatolholcjxpwocnpzws' -or $public.publishable_key -notlike 'sb_publishable_*'){throw 'Invalid Gather public configuration.'}
    $env:VITE_GATHER_CONNECTED_PILOT='1'
    $env:VITE_GATHER_PILOT_PUBLIC_KEY=$public.publishable_key
    $env:VITE_GATHER_PUBLIC_TRIAL='1'
    $env:VITE_GATHER_SUPPORT_EMAIL=$SupportEmail
    $env:CARGO_NET_OFFLINE='true'
    New-Item -ItemType Directory -Force -Path $artifact|Out-Null
    $binary=Join-Path $root 'apps/desktop/src-tauri/target/debug/gather-desktop.exe'
    if($Action -eq 'installer'){
        $proof=Get-Content -Raw -LiteralPath (Join-Path $artifact 'native-build.json')|ConvertFrom-Json
        if((Get-FileHash -LiteralPath $binary).Hash -ne $proof.sha256){throw 'The trial executable differs from the verified native build.'}
        $target=Join-Path $artifact 'installer-target'
        New-Item -ItemType Directory -Force -Path (Join-Path $target 'debug')|Out-Null
        Copy-Item -LiteralPath $binary -Destination (Join-Path $target 'debug/gather-desktop.exe')
        $tools=Join-Path $root 'apps/desktop/src-tauri/target/.tauri'
        if(Test-Path -LiteralPath $tools){Copy-Item -LiteralPath $tools -Destination $target -Recurse -Force}
        $env:CARGO_TARGET_DIR=$target
    }
    $task=if($Action -eq 'native'){'native-trial'}elseif($Action -eq 'installer'){'installer-trial'}else{'build'}
    & (Join-Path $PSScriptRoot 'desktop.ps1') $task
    if($LASTEXITCODE -ne 0){throw 'Gather trial build failed.'}
    if($Action -eq 'native'){
        $copy=Join-Path $artifact 'Gather.exe'
        Copy-Item -LiteralPath $binary -Destination $copy
        @{path=$copy;sha256=(Get-FileHash -LiteralPath $copy).Hash;support=$SupportEmail}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $artifact 'native-build.json') -Encoding utf8
    }
    if($Action -eq 'installer'){
        $setup=Get-ChildItem -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'debug/bundle/nsis') -Filter '*.exe'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
        if(-not $setup){throw 'The installer output was not found.'}
        $destination=Join-Path $artifact 'Gather-Setup.exe'
        Copy-Item -LiteralPath $setup.FullName -Destination $destination
        @{path=$destination;sha256=(Get-FileHash -LiteralPath $destination).Hash;native_sha256=$proof.sha256}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $artifact 'installer.json') -Encoding utf8
    }
} finally {
    foreach($name in $variables){[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')}
}
