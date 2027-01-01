<#
  glb2txt.ps1 - GLB -> Base64 text volumes, each volume < 25 MB

  Usage (Windows PowerShell 5.1 or PowerShell 7):
    powershell -ExecutionPolicy Bypass -File .\glb2txt.ps1 -Path .\windcomb.glb
    powershell -ExecutionPolicy Bypass -File .\glb2txt.ps1 -Path .\flora            # every .glb in the folder
    powershell -ExecutionPolicy Bypass -File .\glb2txt.ps1 -Path a.glb,b.glb -OutDir D:\upload -MaxMB 20

  Output: <OutDir or the source folder\txt_out>\<name>.glb.partNNofMM.txt
  Each volume decodes on its own. Line 1 is a header (part number, byte offset,
  total size, SHA-256) so the receiver can check for missing or damaged volumes.
  Reassemble with tools/vesper/txt2glb.py.
#>
param(
  [Parameter(Mandatory = $true)][string[]]$Path,
  [string]$OutDir,
  [double]$MaxMB = 25
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)   # UTF-8 without BOM

# Base64 with line breaks: every 57 raw bytes -> 76 chars + CRLF = 78 bytes.
# Raw bytes per volume are a multiple of 57 (so also of 3) and every volume
# decodes independently. 4 KB is kept back for the header line.
$limit = [int64]($MaxMB * 1000000) - 4096
$raw = [int64][math]::Floor($limit * 57 / 78)
$raw -= $raw % 57
if ($raw -le 0) { throw "MaxMB is too small" }

$files = @()
foreach ($p in $Path) {
  $item = Get-Item -LiteralPath $p
  if ($item.PSIsContainer) {
    $files += Get-ChildItem -LiteralPath $item.FullName -Filter *.glb -File
  } else {
    $files += $item
  }
}
if ($files.Count -eq 0) { throw "No .glb files found" }

foreach ($f in $files) {
  $bytes = [IO.File]::ReadAllBytes($f.FullName)
  if ($bytes.Length -lt 12 -or $bytes[0] -ne 0x67 -or $bytes[1] -ne 0x6C -or $bytes[2] -ne 0x54 -or $bytes[3] -ne 0x46) {
    Write-Warning "$($f.Name) does not start with 'glTF'; it may not be a binary GLB. Converting it anyway."
  }
  $hash = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLower()
  $n = [int][math]::Max(1, [math]::Ceiling($bytes.Length / [double]$raw))
  if ($OutDir) { $dir = $OutDir } else { $dir = Join-Path $f.DirectoryName 'txt_out' }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null

  Write-Host ("{0}  {1:N2} MB  ->  {2} volume(s)  sha256={3}" -f $f.Name, ($bytes.Length / 1e6), $n, $hash)
  for ($i = 0; $i -lt $n; $i++) {
    $off = [int64]$i * $raw
    $len = [int][math]::Min($raw, $bytes.Length - $off)
    $b64 = [Convert]::ToBase64String($bytes, [int]$off, $len, [Base64FormattingOptions]::InsertLineBreaks)
    # name= goes last so the file name may contain spaces or Chinese characters
    $header = "#GLB2TXT v1 part=$($i + 1)/$n offset=$off length=$len total=$($bytes.Length) sha256=$hash name=$($f.Name)"
    $outName = '{0}.part{1:D2}of{2:D2}.txt' -f $f.Name, ($i + 1), $n
    $out = Join-Path $dir $outName
    [IO.File]::WriteAllText($out, $header + "`r`n" + $b64 + "`r`n", $utf8)
    $size = (Get-Item -LiteralPath $out).Length
    Write-Host ("   {0}  {1:N2} MB" -f $outName, ($size / 1e6))
    if ($size -gt $MaxMB * 1e6) { Write-Warning "$outName is over the $MaxMB MB limit" }
  }
}
Write-Host "Done. Upload every .txt file in $dir"
