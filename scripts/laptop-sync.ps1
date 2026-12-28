# laptop-sync - keeps this Windows laptop's copy of the project the same as main on GitHub.
#
#   powershell -ExecutionPolicy Bypass -File scripts\laptop-sync.ps1 -Install     every 5 minutes, from now on
#   powershell -ExecutionPolicy Bypass -File scripts\laptop-sync.ps1              once, now
#   powershell -ExecutionPolicy Bypass -File scripts\laptop-sync.ps1 -Uninstall   stop
#
# Opening the laptop is enough: a run missed while it slept is made up when it wakes. Fast-forward only: changes that are
# not committed and commits that are not pushed are never touched; the sync waits and says why in .git\laptop-sync.log.
# (Plain ASCII on purpose: Windows PowerShell 5.1 misreads anything else.)
param([switch]$Install, [switch]$Uninstall)

$repo = Split-Path -Parent $PSScriptRoot
$task = 'DrishtiAI laptop sync'
$env:GIT_TERMINAL_PROMPT = '0'

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false
  Write-Output 'The laptop no longer updates itself.'
  exit 0
}

function Say([string]$text) {
  Write-Output $text
  $log = Join-Path $repo '.git/laptop-sync.log'
  $last = ''
  if (Test-Path $log) { $last = [string](Get-Content $log -Tail 1) }
  # the same message every 5 minutes is written once
  if (-not $last.EndsWith("  $text")) { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm') + "  $text") }
}

function Sync {
  Set-Location $repo
  git fetch --quiet origin main 2>$null
  if ($LASTEXITCODE -ne 0) { Write-Output 'GitHub could not be reached; trying again later.'; return }
  $branch = git rev-parse --abbrev-ref HEAD
  if ($branch -ne 'main') { Say "Waiting: this folder is on branch '$branch', not main."; return }
  $head = git rev-parse HEAD
  $new = git rev-parse origin/main
  if ($head -eq $new) { Write-Output 'Already up to date.'; return }
  git merge-base --is-ancestor HEAD origin/main
  if ($LASTEXITCODE -ne 0) { Say 'Waiting: this laptop has commits that are not on GitHub main.'; return }
  if (git status --porcelain --untracked-files=no) { Say 'Waiting: files here have changes that are not committed.'; return }
  $files = git diff --name-only $head $new
  git merge --quiet --ff-only origin/main 2>$null
  if ($LASTEXITCODE -ne 0) { Say 'Waiting: git would not update (a new file here has the same name as one on GitHub?).'; return }
  Say ('Updated to ' + (git log -1 --format='%h'))
  if ($files -match 'package(-lock)?\.json$') { Say 'Packages changed: run  npm ci  and  npm run server:install  before starting the site here.' }
}

if ($Install) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Output 'git is not installed or not on the PATH.'; exit 1 }
  # conhost --headless: no window flashes up every 5 minutes
  $argument = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $argument
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Force -ErrorAction Stop | Out-Null
  Write-Output 'This laptop now updates itself from GitHub every 5 minutes while it is on.'
}
Sync
