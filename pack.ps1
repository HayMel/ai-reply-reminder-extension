<#
.SYNOPSIS
  Packages AI Reply Reminder into a clean, Chrome Web Store-ready ZIP archive in dist/.
  Uses standard forward-slash ZIP paths for full cross-platform & Chrome Web Store compatibility.
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $root 'dist'
$zipName = "ai-reply-reminder-v$version.zip"
$zipPath = Join-Path $distDir $zipName

New-Item -ItemType Directory -Force -Path $distDir | Out-Null
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

# Only include runtime Chrome extension files (no .git, tests, dist, or markdown docs)
$includeItems = @(
  'manifest.json',
  'background.js',
  'icons',
  'shared',
  'content',
  'offscreen',
  'popup',
  'options'
)

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($item in $includeItems) {
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) {
      throw "Required extension asset missing: $item"
    }

    if (Test-Path $src -PathType Leaf) {
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip, $src, $item.Replace('\', '/'), [System.IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
    } else {
      $files = Get-ChildItem -Path $src -Recurse -File
      foreach ($f in $files) {
        $relPath = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $zip, $f.FullName, $relPath, [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
      }
    }
  }
} finally {
  $zip.Dispose()
}

$sizeKb = [Math]::Round((Get-Item $zipPath).Length / 1KB, 1)
Write-Output "Built release package: $zipPath ($sizeKb KB)"
