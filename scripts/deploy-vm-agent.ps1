# PC -> GCP VM: upload the VM runner (tools/vm-agent) and the check scripts, then install it under systemd.
#   powershell -ExecutionPolicy Bypass -File scripts\deploy-vm-agent.ps1            # install + start
#   powershell -ExecutionPolicy Bypass -File scripts\deploy-vm-agent.ps1 -NoStart   # install only
# If %USERPROFILE%\.luno-agent\vm-host-token exists it is moved onto the VM (agent user, mode 600).
# ASCII only: Windows PowerShell 5.1 misreads UTF-8 text in a file without a BOM.
param([string]$Vm = 'luno-dev-vm', [string]$Zone = 'asia-northeast3-a', [switch]$NoStart)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '[1/3] upload'
gcloud compute ssh $Vm --zone $Zone --quiet --command 'rm -rf luno/vm-agent; mkdir -p luno/vm-agent'
gcloud compute scp --recurse tools/vm-agent/src tools/vm-agent/systemd tools/vm-agent/setup tools/vm-agent/test tools/vm-agent/package.json "${Vm}:luno/vm-agent/" --zone $Zone --quiet
gcloud compute scp scripts/verify-cli-auth.sh scripts/setup-clis.sh scripts/sync-projects.sh scripts/vm-github-keys.sh "${Vm}:luno/" --zone $Zone --quiet
$token = Join-Path $env:USERPROFILE '.luno-agent\vm-host-token'
# Move, not copy: the VM rotates the token on first start, so a PC copy is revoked at once and a
# later deploy would overwrite the live token with it. Re-issue with provision-host.mjs if needed.
if (Test-Path $token) {
  gcloud compute scp $token "${Vm}:luno/host-token" --zone $Zone --quiet
  if ($LASTEXITCODE -eq 0) { Remove-Item $token -Force }
}

Write-Host '[2/3] install'
$start = if ($NoStart) { '' } else { '--start' }
# The gcloud PowerShell wrapper re-parses --command: keep it free of quotes, parentheses and &&.
gcloud compute ssh $Vm --zone $Zone --quiet --command "sed -i 's/\r$//' luno/vm-agent/setup/remote-deploy.sh; bash luno/vm-agent/setup/remote-deploy.sh $start"

Write-Host '[3/3] check'
gcloud compute ssh $Vm --zone $Zone --quiet --command 'systemctl is-active luno-vm-agent luno-hermes-adapter; sudo tail -n 5 /home/agent/.local/state/luno-vm-agent/agent.log'
