# Runs one core load scenario (crates/chat/tests/load.rs) against a throwaway Postgres and local Redis, and samples
# the process's CPU and memory each second. Each run makes a database of its own on that server. TEST_DATABASE_URL
# is used when set (a throwaway Neon branch: Postgres on Windows is too slow to measure with), else local Postgres.
# Never point it at a database people use.
#   ./scripts/load.ps1 many_people @{ LOAD_PEOPLE = 100; LOAD_CHATS = 2 }
param([string]$Scenario = "many_people", [hashtable]$Sizes = @{})
if (-not $env:TEST_DATABASE_URL) { $env:TEST_DATABASE_URL = "postgres://postgres@127.0.0.1:5432/postgres" }
foreach ($key in $Sizes.Keys) { Set-Item "env:$key" $Sizes[$key] }
$out = New-TemporaryFile
$job = Start-Process cargo -ArgumentList "test --release -q -p tara-chat --test load -- --ignored --nocapture --exact $Scenario" -NoNewWindow -PassThru -RedirectStandardOutput $out
$cores = [Environment]::ProcessorCount
$samples = @()
while (-not $job.HasExited) {
  Start-Sleep -Milliseconds 1000
  $p = Get-Process | Where-Object { $_.ProcessName -like "load-*" } | Select-Object -First 1
  if ($p) {
    $samples += [pscustomobject]@{ cpu = $p.TotalProcessorTime.TotalSeconds; at = Get-Date; mb = [math]::Round($p.WorkingSet64 / 1MB) }
  }
}
$pg = (Get-Process postgres -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum / 1MB
$line = Get-Content $out | Where-Object { $_ -like "LOAD *" } | Select-Object -Last 1
$loads = @()
for ($i = 1; $i -lt $samples.Count; $i++) {
  $secs = ($samples[$i].at - $samples[$i - 1].at).TotalSeconds
  if ($secs -gt 0) { $loads += ($samples[$i].cpu - $samples[$i - 1].cpu) / $secs }
}
$peak = if ($loads.Count) { ($loads | Measure-Object -Maximum).Maximum } else { 0 }
$avg = if ($loads.Count) { ($loads | Measure-Object -Average).Average } else { 0 }
$mb = if ($samples.Count) { ($samples | Measure-Object mb -Maximum).Maximum } else { 0 }
"$line"
"CORE cpu_avg_cores={0:N2} cpu_peak_cores={1:N2} of {2} threads, rss_peak_mb={3}, postgres_rss_mb={4:N0}" -f $avg, $peak, $cores, $mb, $pg
Get-Content $out | Where-Object { $_ -match "panicked|FAILED|error" } | Select-Object -First 5
