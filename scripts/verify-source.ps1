[CmdletBinding()]
param(
  [string]$SourceRoot = '',
  [switch]$SkipHash
)

$usingDefaultSource = -not $SourceRoot
if ($usingDefaultSource) {
  $SourceRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\app\MusicConverter_Pro'))
}

$ErrorActionPreference = 'Stop'
$expectedHashes = @{
  'server.js' = '1C2D9AEDA971AF62565A8D140C1FA51712B9C0933B275DAD1AEA1D7C66F4B53F'
  'decrypt.js' = '3BEC4922E2B58EE40E5F547ED12498A04327736514B3CCFD540358439B6F02E3'
  'kgm.js' = '1B386F823E2D09FDF52A0A6C25B51C2FF656AD0C3A649E817AEA3966A06C665C'
  'public\index.html' = 'D80C27A4A19C80D1DC678184E3892AD6571134445FC44D21A42D3C487B5CE591'
}

if ($usingDefaultSource) {
  Write-Host '源码目录: app\MusicConverter_Pro（相对交接包根目录）'
} else {
  Write-Host "源码目录: $SourceRoot"
}
if (-not (Test-Path -LiteralPath $SourceRoot)) {
  throw "源码目录不存在: $SourceRoot"
}

$required = @('node\node.exe', 'ffmpeg.exe', 'server.js', 'decrypt.js', 'kgm.js', 'public\index.html')
foreach ($relative in $required) {
  $full = Join-Path $SourceRoot $relative
  if (-not (Test-Path -LiteralPath $full)) {
    throw "缺少运行时文件: $relative"
  }
}

$node = Join-Path $SourceRoot 'node\node.exe'
$ffmpeg = Join-Path $SourceRoot 'ffmpeg.exe'

function Get-Sha256Hex([string]$Path) {
  $stream = [System.IO.File]::OpenRead($Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    return ([System.BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '')
  } finally {
    $sha.Dispose()
    $stream.Dispose()
  }
}

Write-Host ("Node: " + (& $node --version))
Write-Host ("FFmpeg: " + ((& $ffmpeg -version | Select-Object -First 1)))

foreach ($name in @('server.js', 'decrypt.js', 'kgm.js')) {
  & $node --check (Join-Path $SourceRoot $name)
  if ($LASTEXITCODE -ne 0) { throw "JavaScript 语法检查失败: $name" }
  Write-Host "语法通过: $name"
}

$htmlCheck = "const fs=require('fs');const h=fs.readFileSync(process.argv[1],'utf8');const s=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)];if(s.length!==1)throw new Error('script count '+s.length);new Function(s[0][1]);console.log('HTML_SCRIPT_SYNTAX_OK');"
& $node -e $htmlCheck (Join-Path $SourceRoot 'public\index.html')
if ($LASTEXITCODE -ne 0) { throw '网页脚本语法检查失败' }

if (-not $SkipHash) {
  foreach ($name in $expectedHashes.Keys) {
    $actual = Get-Sha256Hex (Join-Path $SourceRoot $name)
    if ($actual -ne $expectedHashes[$name]) {
      throw "基线哈希不一致: $name`n期望: $($expectedHashes[$name])`n实际: $actual`n如果这是有意修改，请使用 -SkipHash，并更新 docs/08-source-manifest.md。"
    }
    Write-Host "哈希匹配: $name"
  }
}

Write-Host '项目自检通过。注意：本脚本只检查静态基线，不替代真实音频转换和根目录写入测试。' -ForegroundColor Green
