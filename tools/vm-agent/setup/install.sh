#!/usr/bin/env bash
# VM에 러너 설치/갱신(root). PC에서: scripts/deploy-vm-agent.ps1 이 이 폴더를 올리고 이 스크립트를 실행한다.
#   sudo bash /home/<you>/luno/vm-agent/setup/install.sh [--start]
# 설정 파일(vm-agent.json)과 호스트 토큰(host-token)이 없으면 설치만 하고 시작하지 않는다.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo로 실행하세요" >&2; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DEST=/opt/luno-vm-agent
CFG=/home/agent/.config/luno-agent

rsync -a --delete --exclude test "$SRC/" "$DEST/"
install -d -o agent -g agent -m 700 "$CFG" /home/agent/.local/state/luno-vm-agent
install -d "$DEST/scripts"
for s in verify-cli-auth.sh setup-clis.sh sync-projects.sh; do
  if [ -f "/home/agent/luno/$s" ]; then install -m 755 "/home/agent/luno/$s" "$DEST/scripts/$s"; fi
done
chown -R root:root "$DEST" && chmod -R go-w "$DEST"
cp "$DEST"/systemd/*.service "$DEST"/systemd/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable luno-hermes-adapter.service luno-vm-agent.service luno-auth-watchdog.timer >/dev/null

if [ ! -f "$CFG/vm-agent.json" ]; then
  cat > "$CFG/vm-agent.json" <<'EOF'
{
  "baseUrl": "https://luno-messenger.dnjstjqppk.workers.dev/api/v1",
  "alertSlug": "luno_dev",
  "engines": ["claude", "gemini", "codex", "muse"]
}
EOF
  chown agent:agent "$CFG/vm-agent.json" && chmod 600 "$CFG/vm-agent.json"
  echo "기본 설정을 만들었습니다: $CFG/vm-agent.json"
fi
[ -f /workspace/projects.registry.json ] || { echo '{ "projects": [] }' > /workspace/projects.registry.json; chown agent:agent /workspace/projects.registry.json; }

if [ ! -f "$CFG/host-token" ]; then
  echo "호스트 토큰이 아직 없습니다($CFG/host-token). PC에서 setup/provision-host.mjs 를 실행한 뒤 다시 실행하세요."
  echo "INSTALLED_NOT_STARTED"; exit 0
fi
chown agent:agent "$CFG/host-token" && chmod 600 "$CFG/host-token"
systemctl start luno-auth-watchdog.service || true
if [ "${1:-}" = "--start" ]; then
  systemctl restart luno-hermes-adapter.service luno-vm-agent.service
  systemctl start luno-auth-watchdog.timer
  sleep 3
  systemctl --no-pager --lines=5 status luno-vm-agent.service | head -12
fi
echo "INSTALL_DONE"
