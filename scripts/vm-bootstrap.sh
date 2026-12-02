#!/usr/bin/env bash
# GCP VM 초기 설정 (Ubuntu 24.04 LTS x86_64). root(sudo)로 실행, 여러 번 실행해도 안전하다.
# 설계서: docs/GCP_LUNO_HERMES_BLUEPRINT.md 3·4장. 터널(cloudflared)은 결정 D2로 설치하지 않는다.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo bash $0 로 실행하세요" >&2; exit 1; }
AGENT_USER="${AGENT_USER:-agent}"
export DEBIAN_FRONTEND=noninteractive

echo "[1/7] 기본 패키지"
apt-get update -q
apt-get install -y -q git jq tmux bubblewrap python3 python3-venv python3-pip pipx build-essential \
  curl ca-certificates unzip rsync golang-go docker.io sysstat gh

echo "[2/7] Node.js LTS"
if ! command -v node >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_lts.x | bash -
  apt-get install -y -q nodejs
fi

echo "[3/7] 작업 사용자(${AGENT_USER})와 /workspace"
id "$AGENT_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$AGENT_USER"
usermod -aG docker "$AGENT_USER"
for d in /workspace /workspace/projects /workspace/worktrees /workspace/locks /workspace/.pnpm-store; do
  install -d -o "$AGENT_USER" -g "$AGENT_USER" "$d"
done
sudo -u "$AGENT_USER" -H bash -c 'cd "$HOME"
  npm config set prefix "$HOME/.npm-global"
  grep -q npm-global "$HOME/.profile" || echo "export PATH=\$HOME/.local/bin:\$HOME/.npm-global/bin:\$PATH" >> "$HOME/.profile"
  mkdir -p "$HOME/.config/luno-agent" && chmod 700 "$HOME/.config/luno-agent"'

echo "[4/7] 스왑 8GB"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 8G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
fi
grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab

echo "[5/7] bubblewrap 샌드박스 허용 (Ubuntu 24.04 AppArmor userns 제한은 bwrap에만 예외)"
cat > /etc/apparmor.d/bwrap <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
apparmor_parser -r /etc/apparmor.d/bwrap

echo "[6/7] 디스크 자동 정리 (매주 일요일 04:30)"
cat > /etc/cron.d/luno-cleanup <<EOF
30 4 * * 0 root docker system prune -af --filter until=168h >/dev/null 2>&1
45 4 * * 0 ${AGENT_USER} bash -lc 'pnpm store prune' >/dev/null 2>&1
50 4 * * 0 root journalctl --vacuum-time=14d >/dev/null 2>&1
EOF
chmod 644 /etc/cron.d/luno-cleanup

echo "[7/7] 확인"
printf '%-10s %s\n' git "$(git --version)" node "$(node -v)" go "$(go version | cut -d' ' -f3)" \
  docker "$(docker --version | cut -d, -f1)" python "$(python3 --version)" bwrap "$(bwrap --version)"
sudo -u "$AGENT_USER" bwrap --ro-bind / / --unshare-user --unshare-pid true && echo "bwrap      샌드박스 OK"
free -h | awk 'NR<=3'
df -h /workspace | tail -1
echo "BOOTSTRAP_DONE"
