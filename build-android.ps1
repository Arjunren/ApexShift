param(
    [string]$Sdk = $env:ANDROID_HOME,
    [string]$Jdk = $env:JAVA_HOME,
    [switch]$DebugWebView
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$portable = Join-Path $project '.android-sdk'
$androidSource = Join-Path $project 'android'
$manifestFile = Join-Path $androidSource 'AndroidManifest.xml'
[xml]$manifest = Get-Content -LiteralPath $manifestFile -Raw
$version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')

function Find-AndroidFile([string]$file, [string[]]$candidates) {
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return $candidate }
    }
    throw "Missing $file. Install Android platform 35 and Build Tools 35.0.0, then set ANDROID_HOME."
}

function Run([string]$program, [string[]]$arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "$program exited with code $LASTEXITCODE." }
}

if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (!$Jdk) {
    $jdkLocal = Get-ChildItem -LiteralPath (Join-Path $portable 'jdk') -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($jdkLocal) { $Jdk = $jdkLocal.FullName }
    else {
        $javaFromPath = Get-Command java.exe -ErrorAction SilentlyContinue
        if ($javaFromPath) { $Jdk = Split-Path (Split-Path $javaFromPath.Source) }
        else { throw 'Install JDK 17 and set JAVA_HOME.' }
    }
}

$sdkBuild = Join-Path $Sdk 'build-tools\35.0.0'
$portableBuild = Join-Path $portable 'build-tools_r35_windows\android-15'
$aapt = Find-AndroidFile 'aapt2.exe' @((Join-Path $sdkBuild 'aapt2.exe'), (Join-Path $portableBuild 'aapt2.exe'))
$buildTools = Split-Path $aapt
$platform = Find-AndroidFile 'android.jar' @(
    (Join-Path $Sdk 'platforms\android-35\android.jar'),
    (Join-Path $Sdk 'platforms\android-35-ext15\android.jar'),
    (Join-Path $portable 'platform-35-ext15_r01\android-35-ext15\android.jar')
)
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$jar = Join-Path $Jdk 'bin\jar.exe'
$keytool = Join-Path $Jdk 'bin\keytool.exe'

$out = Join-Path $project 'build'
$work = Join-Path $out ('android-' + [guid]::NewGuid().ToString('N'))
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
$resources = Join-Path $work 'resources.zip'
$bytecode = Join-Path $work 'classes.jar'
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$signed = Join-Path $work 'signed.apk'
$keystore = Join-Path $out 'apex-test.jks'
$apkName = if ($DebugWebView) { "ApexShift-$version-qa.apk" } else { "ApexShift-$version.apk" }
$apk = Join-Path $out $apkName
New-Item -ItemType Directory -Force -Path $classes, $dex | Out-Null

try {
    $javaSources = @(Get-ChildItem -LiteralPath (Join-Path $androidSource 'src') -Recurse -Filter '*.java' | ForEach-Object FullName)
    Run $javac (@('--release', '8', '-encoding', 'UTF-8', '-classpath', $platform, '-d', $classes) + $javaSources)
    Run $jar @('--create', '--file', $bytecode, '-C', $classes, '.')
    Run $java @('-cp', (Join-Path $buildTools 'lib\d8.jar'), 'com.android.tools.r8.D8',
        '--release', '--min-api', '30', '--lib', $platform, '--output', $dex, $bytecode)
    Run $aapt @('compile', '--dir', (Join-Path $androidSource 'res'), '-o', $resources)
    $link = @('link', '-I', $platform, '--manifest', $manifestFile,
        '-A', (Join-Path $project 'game'), '-o', $unsigned, $resources)
    if ($DebugWebView) { $link += '--debug-mode' }
    Run $aapt $link

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        Get-ChildItem -LiteralPath $dex -Filter '*.dex' | ForEach-Object {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $_.Name) | Out-Null
        }
    } finally {
        $zip.Dispose()
    }
    Run (Join-Path $buildTools 'zipalign.exe') @('-f', '-p', '4', $unsigned, $aligned)
    if (!(Test-Path -LiteralPath $keystore)) {
        Run $keytool @('-genkeypair', '-keystore', $keystore, '-storepass', 'android', '-keypass', 'android',
            '-alias', 'apex-test', '-dname', 'CN=Apex Shift Test,O=Meridian', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000')
    }
    $signer = Join-Path $buildTools 'lib\apksigner.jar'
    Run $java @('-jar', $signer, 'sign', '--ks', $keystore, '--ks-key-alias', 'apex-test',
        '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--v4-signing-enabled', 'false',
        '--out', $signed, $aligned)
    Run $java @('-jar', $signer, 'verify', '--verbose', $signed)
    Copy-Item -LiteralPath $signed -Destination $apk -Force
    Get-Item -LiteralPath $apk
} finally {
    $resolved = (Resolve-Path -LiteralPath $work).Path
    $expectedParent = (Resolve-Path -LiteralPath $out).Path
    if ((Split-Path $resolved) -eq $expectedParent -and (Split-Path $resolved -Leaf) -match '^android-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
