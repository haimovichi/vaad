# Full backup of the whole database (every building) with pg_dump, to a folder you choose (for example a Google Drive folder).
#
#   $env:VAAD_DB_URL = 'postgresql://postgres:<password>@db.<project>.supabase.co:5432/postgres'   # Supabase: Project Settings -> Database -> Connection string
#   .\scripts\backup-db.ps1 -To 'G:\My Drive\vaad-backups' -Keep 30
#
# Needs the PostgreSQL client tools (pg_dump 15 or newer). Install: winget install PostgreSQL.PostgreSQL (the client tools are enough).
# The file holds names, phones and bank accounts: keep the folder private, never commit it. The connection string stays in the
# environment of the shell (or in Windows Credential Manager); it is never written to a file here.
param(
  [Parameter(Mandatory = $true)][string]$To,
  [int]$Keep = 30
)
$ErrorActionPreference = 'Stop'
if (-not $env:VAAD_DB_URL) { throw 'Set $env:VAAD_DB_URL first (see the top of this file).' }
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) { throw 'pg_dump was not found. Install the PostgreSQL client tools (winget install PostgreSQL.PostgreSQL).' }
New-Item -ItemType Directory -Force $To | Out-Null
$file = Join-Path $To ('vaad-db-' + (Get-Date -Format 'yyyy-MM-dd-HHmm') + '.dump')
# custom format: compressed, and pg_restore can restore all of it or only some tables; the schemas of Supabase itself are left out
pg_dump $env:VAAD_DB_URL --format=custom --no-owner --no-privileges --schema=public --schema=auth --file=$file
if ($LASTEXITCODE -ne 0) { Remove-Item $file -ErrorAction SilentlyContinue; throw "pg_dump failed ($LASTEXITCODE)" }
$size = (Get-Item $file).Length
if ($size -lt 20000) { throw "the backup is suspiciously small ($size bytes): $file" }
Write-Host ("Backup written: {0} ({1:N0} KB)" -f $file, ($size / 1KB))
# old backups: keep the newest $Keep
Get-ChildItem $To -Filter 'vaad-db-*.dump' | Sort-Object LastWriteTime -Descending | Select-Object -Skip $Keep | Remove-Item -Force
