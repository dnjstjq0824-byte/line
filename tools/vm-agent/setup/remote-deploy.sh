#!/usr/bin/env bash
# deploy-vm-agent.ps1 가 VM에서 실행하는 부분(접속한 본인 계정으로, sudo 사용).
# 올라온 파일의 Windows 줄바꿈을 고치고, 스크립트·토큰을 agent 사용자 쪽에 넣고, 설치한다.
set -euo pipefail
cd "$HOME"
find luno -type f \( -name '*.sh' -o -name '*.service' -o -name '*.timer' -o -name '*.mjs' -o -name '*.json' \) -exec sed -i 's/\r$//' {} +
sudo install -d -o agent -g agent /home/agent/luno /home/agent/.config/luno-agent
for s in verify-cli-auth.sh setup-clis.sh sync-projects.sh vm-github-keys.sh; do
  [ -f "luno/$s" ] && sudo install -o agent -g agent -m 755 "luno/$s" /home/agent/luno/
done
if [ -f luno/host-token ]; then
  sudo install -o agent -g agent -m 600 luno/host-token /home/agent/.config/luno-agent/host-token
  rm -f luno/host-token
fi
sudo bash luno/vm-agent/setup/install.sh "${1:-}"
