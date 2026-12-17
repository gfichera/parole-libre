#requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$UseCache,
    [string]$Destination = (Join-Path $PSScriptRoot 'build'),
    [ValidateSet('Installer', 'Zip')][string]$PackageFormat = 'Installer',
    [string]$UpdateInstalledAt
)

$ErrorActionPreference = 'Stop'
if ($UpdateInstalledAt -and $PackageFormat -ne 'Zip') {
    throw 'La mise à jour directe utilise le format Zip.'
}
$cache = (New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'cache')).FullName
$build = (New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'build')).FullName
$feed = (New-Item -ItemType Directory -Force (Join-Path $cache 'feed')).FullName

function Get-Checksum($Path, $Algorithm) {
    $stream = [IO.File]::OpenRead($Path)
    $digest = [Security.Cryptography.HashAlgorithm]::Create($Algorithm)
    try {
        return [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-', '')
    } finally {
        $digest.Dispose()
        $stream.Dispose()
    }
}

function Get-Dependency($Folder, $Name, $Url, $Hash, $Algorithm = 'SHA256') {
    $target = Join-Path $Folder $Name
    if (!$UseCache -and !(Test-Path -LiteralPath $target)) {
        & curl.exe -fLsS --retry 2 --connect-timeout 25 --output "$target.part" $Url
        if ($LASTEXITCODE) { throw "Échec du téléchargement de $Name." }
        if ((Get-Checksum "$target.part" $Algorithm) -ne $Hash) {
            throw "Empreinte invalide pour $Name."
        }
        Move-Item -LiteralPath "$target.part" -Destination $target -Force
    }
    if (!(Test-Path -LiteralPath $target) -or
        (Get-Checksum $target $Algorithm) -ne $Hash) {
        throw "Fichier absent ou empreinte invalide pour $Name."
    }
}

function Update-LocalInstallation($Source, $Installation) {
    $targetRoot = (Resolve-Path -LiteralPath $Installation).Path
    $application = Join-Path $targetRoot 'ParoleLibre.exe'
    if ((Get-Item -LiteralPath $application).VersionInfo.ProductName -ne 'Parole libre CamemBERT') {
        throw 'Le dossier indiqué ne contient pas une installation de Parole libre CamemBERT.'
    }
    if (Get-Process -Name ParoleLibre -ErrorAction SilentlyContinue | Where-Object Path -eq $application) {
        throw 'Ferme Parole libre avant la mise à jour.'
    }

    $updates = @(foreach ($file in (Get-ChildItem -LiteralPath $Source -File -Recurse)) {
        $relative = $file.FullName.Substring($Source.Length + 1)
        $target = Join-Path $targetRoot $relative
        $original = Test-Path -LiteralPath $target -PathType Leaf
        $hash = Get-Checksum $file.FullName SHA256
        if (!$original -or (Get-Checksum $target SHA256) -ne $hash) {
            [pscustomobject]@{ Relative = $relative; Source = $file.FullName; Target = $target; Original = $original; Hash = $hash }
        }
    })
    if (!$updates.Count) { return }

    $backup = (New-Item -ItemType Directory (Join-Path $build ('backup-' + [Guid]::NewGuid().ToString('N')))).FullName
    foreach ($update in $updates | Where-Object Original) {
        $saved = Join-Path $backup $update.Relative
        New-Item -ItemType Directory -Force (Split-Path -Parent $saved) | Out-Null
        Copy-Item -LiteralPath $update.Target -Destination $saved
    }

    $applied = [Collections.Generic.List[object]]::new()
    try {
        foreach ($update in $updates) {
            New-Item -ItemType Directory -Force (Split-Path -Parent $update.Target) | Out-Null
            $applied.Add($update)
            Copy-Item -LiteralPath $update.Source -Destination $update.Target -Force
            if ((Get-Checksum $update.Target SHA256) -ne $update.Hash) {
                throw "Empreinte invalide après installation pour $($update.Relative)."
            }
        }
    } catch {
        foreach ($update in $applied) {
            if ($update.Original) {
                Copy-Item -LiteralPath (Join-Path $backup $update.Relative) -Destination $update.Target -Force -ErrorAction Continue
            } elseif (Test-Path -LiteralPath $update.Target -PathType Leaf) {
                Remove-Item -LiteralPath $update.Target -Force -ErrorAction Continue
            }
        }
        throw
    }
    Write-Host "Parole libre mis à jour dans $targetRoot."
}

Get-Dependency $cache 'dotnet-sdk.zip' 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.405/dotnet-sdk-10.0.405-win-x64.zip' '0f6f74b00a3a610520f722ae54ef00fdd5039df797eae23f42ed705a0d7d156759ca4aedbf888f5039d60d75e9a547e330e03e3f73a567a06c519fb09237c282' 'SHA512'
Get-Dependency $feed 'microsoft.web.webview2.1.0.4370.26.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4370.26/microsoft.web.webview2.1.0.4370.26.nupkg' '1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4'
Get-Dependency $feed 'microsoft.netcore.app.runtime.win-x64.10.0.16.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.netcore.app.runtime.win-x64/10.0.16/microsoft.netcore.app.runtime.win-x64.10.0.16.nupkg' 'e5ecd16b22cc7e7268a7974845e343f893749e17d60a0c5af3913401c534bcfc'
Get-Dependency $feed 'microsoft.windowsdesktop.app.runtime.win-x64.10.0.16.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.windowsdesktop.app.runtime.win-x64/10.0.16/microsoft.windowsdesktop.app.runtime.win-x64.10.0.16.nupkg' '78f2004aa778cd044cdcb0250b4d389ff12c5263eb3be856dd2db9991bd4ecb2'
Get-Dependency $feed 'microsoft.aspnetcore.app.runtime.win-x64.10.0.16.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.aspnetcore.app.runtime.win-x64/10.0.16/microsoft.aspnetcore.app.runtime.win-x64.10.0.16.nupkg' '063a62b6b69c8c7bcbaf06cb3fdd3679a804724d00745c57dc624637ee88d97c'
Get-Dependency $feed 'microsoft.windows.sdk.net.ref.10.0.19041.57.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.net.ref/10.0.19041.57/microsoft.windows.sdk.net.ref.10.0.19041.57.nupkg' '90b18f2cf7d7a23f5b0bfe2b86d8dda45881481f677ce36eccaf6e9ab50b6b4b'
$modelRuntimeDependencies = @(
    @('microsoft.ml.onnxruntime.directml', '1.24.4', '57e9f11b73437bef7a309496135d4c1f96b1a8e9ddba60013fa27bfc1d788681'),
    @('microsoft.ml.onnxruntime.managed', '1.24.4', '95cc5d366e876bcc9c39e87af277278aa3df56108fb572c884bf21f6b9e22182'),
    @('microsoft.ai.directml', '1.15.4', '4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9'),
    @('system.memory', '4.5.5', '10f43da352a29fb2b3188e4edd4dcf5100194c8b526e4f61fe2e2b5623775a22'),
    @('system.numerics.tensors', '9.0.0', 'b750243c36002a62b28b1ac5d3fbc284ad340ba1494cc36aca110611a0b1f959'),
    @('system.runtime.compilerservices.unsafe', '6.1.2', '5f6a7f53af3465f92beb6da873ebe0e496206c313313b98badee4355a6b25937'),
    @('tokenizers.dotnet', '1.4.1', 'c8b0ef58533e4cb872cc0403947a2c801475051c8e15c5b5e4eb277e58c6411f'),
    @('tokenizers.dotnet.runtime.win-x64', '1.4.1', '077910a620d5a908ebe784cec156f8bcb351c5fdea747fda0d7aa1cb8ec1e536')
)
foreach ($dependency in $modelRuntimeDependencies) {
    $id, $version, $hash = $dependency
    $name = "$id.$version.nupkg"
    Get-Dependency $feed $name "https://api.nuget.org/v3-flatcontainer/$id/$version/$name" $hash
}
Get-Dependency $cache 'llama-win-cpu-x64.zip' 'https://github.com/ggml-org/llama.cpp/releases/download/b13105/llama-b13105-bin-win-cpu-x64.zip' '8ee63af57810d28f7368638889567e5b46a9f255d32b14759a9811da2381e07a'
Get-Dependency $cache 'llama-win-vulkan-x64.zip' 'https://github.com/ggml-org/llama.cpp/releases/download/b13105/llama-b13105-bin-win-vulkan-x64.zip' '4abb7462a29a2b9b86a6353411951bccbe1172fcc46dd166af9cad849e7eb8f6'
Get-Dependency $cache 'llama-license.txt' 'https://raw.githubusercontent.com/ggml-org/llama.cpp/7750660a9/LICENSE' '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d'
$unpack = @{ 'dotnet-sdk.zip' = 'dotnet'; 'llama-win-cpu-x64.zip' = 'llama'; 'llama-win-vulkan-x64.zip' = 'llama-vulkan' }
if ($PackageFormat -eq 'Installer') {
    Get-Dependency $cache 'nsis.zip' 'https://sourceforge.net/projects/nsis/files/NSIS%203/3.11/nsis-3.11.zip/download' 'c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1'
    Get-Dependency $cache 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe' 'https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/c9f98371-ad68-4ab8-b2d1-35c992a924bd/MicrosoftEdgeWebView2RuntimeInstallerX64.exe' 'e5b687c6ac28691e4d367f2f697e702f387cac7d41c3eacb28a81af1661ad81b'
    Get-Dependency $cache 'vc_redist.x64.exe' 'https://download.visualstudio.microsoft.com/download/pr/abe25094-a33b-4d5d-8ada-f9e2e1bdd7a0/7ACA0477C32519E54D888102ECF02495C8C05F83D61858A73BF75958DDC29835/VC_redist.x64.exe' '7aca0477c32519e54d888102ecf02495c8c05f83d61858a73bf75958ddc29835'
    $unpack['nsis.zip'] = 'nsis'
}
foreach ($archive in $unpack.Keys) {
    $folder = Join-Path $cache $unpack[$archive]
    if (!(Test-Path -LiteralPath "$folder/.unpacked")) {
        New-Item -ItemType Directory -Force $folder | Out-Null
        & "$env:SystemRoot/System32/tar.exe" -xf (Join-Path $cache $archive) -C $folder
        if ($LASTEXITCODE) { throw "Échec de l’extraction de $archive." }
        New-Item -ItemType File -Force "$folder/.unpacked" | Out-Null
    }
}

$env:DOTNET_CLI_HOME = Join-Path $cache 'dotnet-home'
$env:NUGET_PACKAGES = Join-Path $cache 'packages'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_NOLOGO = '1'
$env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = '0'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$nugetConfig = Join-Path $cache 'NuGet.Config'
'<configuration><packageSources><clear /></packageSources></configuration>' | Set-Content -LiteralPath $nugetConfig -Encoding utf8
$dotnet = Join-Path $cache 'dotnet/dotnet.exe'
$project = Join-Path $PSScriptRoot 'ParoleLibre.csproj'
$stage = (New-Item -ItemType Directory (Join-Path $build ([Guid]::NewGuid().ToString('N')))).FullName

& $dotnet restore $project -r win-x64 -p:SelfContained=true --configfile $nugetConfig --source $feed --nologo
if ($LASTEXITCODE) { throw 'Échec de la restauration .NET.' }
& $dotnet publish $project -c Release -r win-x64 --self-contained true --no-restore -o $stage --nologo -p:DebugType=none -p:DebugSymbols=false
if ($LASTEXITCODE) { throw 'Échec de la compilation .NET.' }

foreach ($runtime in @('cpu', 'vulkan')) {
    $sourceRuntime = if ($runtime -eq 'cpu') { 'llama' } else { 'llama-vulkan' }
    $targetRuntime = (New-Item -ItemType Directory -Force (Join-Path $stage "llama/$runtime")).FullName
    foreach ($pattern in @('ggml*.dll','libomp.dll','llama.dll','llama-common.dll','llama-server-impl.dll',
        'llama-server.exe','mtmd.dll','LICENSE-LLVM-OpenMP')) {
        Copy-Item -Path (Join-Path "$cache/$sourceRuntime" $pattern) -Destination $targetRuntime
    }
}
$licenses = (New-Item -ItemType Directory (Join-Path $stage 'licences')).FullName
Copy-Item -LiteralPath "$PSScriptRoot/lexique-licence.txt","$cache/llama-license.txt" -Destination $licenses
Copy-Item -LiteralPath "$PSScriptRoot/licences/camembertv2.txt","$PSScriptRoot/licences/tokenizers-dotnet.txt","$PSScriptRoot/licences/huggingface-tokenizers.txt" -Destination $licenses
$onnx = Join-Path $env:NUGET_PACKAGES 'microsoft.ml.onnxruntime.directml/1.24.4'
Copy-Item -LiteralPath "$onnx/LICENSE" -Destination "$licenses/onnxruntime-LICENSE.txt"
Copy-Item -LiteralPath "$onnx/ThirdPartyNotices.txt" -Destination "$licenses/onnxruntime-ThirdPartyNotices.txt"
$directml = Join-Path $env:NUGET_PACKAGES 'microsoft.ai.directml/1.15.4'
Copy-Item -LiteralPath "$directml/LICENSE.txt" -Destination "$licenses/directml-LICENSE.txt"
Copy-Item -LiteralPath "$directml/LICENSE-CODE.txt" -Destination "$licenses/directml-LICENSE-CODE.txt"
Copy-Item -LiteralPath "$directml/ThirdPartyNotices.txt" -Destination "$licenses/directml-ThirdPartyNotices.txt"
$debugLibrary = Join-Path $stage 'DirectML.Debug.dll'
if (Test-Path -LiteralPath $debugLibrary) { Remove-Item -LiteralPath $debugLibrary }
Copy-Item -LiteralPath "$cache/dotnet/LICENSE.txt" -Destination "$licenses/dotnet-LICENSE.txt"
Copy-Item -LiteralPath "$cache/dotnet/ThirdPartyNotices.txt" -Destination "$licenses/dotnet-ThirdPartyNotices.txt"
$webview = Join-Path $env:NUGET_PACKAGES 'microsoft.web.webview2/1.0.4370.26'
Copy-Item -LiteralPath "$webview/LICENSE.txt" -Destination "$licenses/webview2-LICENSE.txt"
Copy-Item -LiteralPath "$webview/NOTICE.txt" -Destination "$licenses/webview2-NOTICE.txt"

$output = (New-Item -ItemType Directory -Force $Destination).FullName
$release = ([version](Get-Item -LiteralPath "$stage/ParoleLibre.exe").VersionInfo.FileVersion).ToString(3)
$packageName = "Parole-Libre-$release-Windows-x64"
if ($PackageFormat -eq 'Zip') {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = Join-Path $output "$packageName.zip"
    $temporary = Join-Path $build ((Split-Path -Leaf $stage) + '.zip')
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $temporary, [IO.Compression.CompressionLevel]::Fastest, $false)
    Move-Item -LiteralPath $temporary -Destination $archive -Force
    if ($UpdateInstalledAt) { Update-LocalInstallation $stage $UpdateInstalledAt }
    Get-Item -LiteralPath $archive
    return
}

$install = [Collections.Generic.List[string]]::new()
$uninstall = [Collections.Generic.List[string]]::new()
$directories = Get-ChildItem -LiteralPath $stage -Directory -Recurse
foreach ($group in (Get-ChildItem -LiteralPath $stage -File -Recurse | Group-Object DirectoryName)) {
    $relative = $group.Name.Substring($stage.Length)
    $install.Add(('SetOutPath "$INSTDIR{0}"' -f $relative))
    foreach ($file in $group.Group) {
        $install.Add(('File "{0}"' -f $file.FullName))
        $uninstall.Add(('Delete "$INSTDIR{0}\{1}"' -f $relative, $file.Name))
    }
}
foreach ($directory in ($directories | Sort-Object { $_.FullName.Length } -Descending)) {
    $uninstall.Add(('RMDir "$INSTDIR{0}"' -f $directory.FullName.Substring($stage.Length)))
}
$installList = Join-Path $build 'install-files.nsh'
$uninstallList = Join-Path $build 'uninstall-files.nsh'
$install | Set-Content -LiteralPath $installList -Encoding utf8
$uninstall | Set-Content -LiteralPath $uninstallList -Encoding utf8

$installer = Join-Path $output "$packageName.exe"
& "$cache/nsis/nsis-3.11/makensis.exe" /V3 /INPUTCHARSET UTF8 "/DSETUP_PATH=$installer" "/DCACHE_PATH=$cache" "/DINSTALL_LIST=$installList" "/DUNINSTALL_LIST=$uninstallList" "$PSScriptRoot/setup.nsi"
if ($LASTEXITCODE) { throw "Échec de la création de l’installateur." }
Get-Item -LiteralPath $installer
