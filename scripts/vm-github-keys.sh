#!/usr/bin/env bash
# VM(agent)에서 GitHub 접근 준비: 계정 2개(dnjstjq0824-byte, dnjstjqppk-dev)에 SSH 키 1개씩.
# 저장소 주소는 git@github-0824:… / git@github-ppk:… 별칭을 쓴다(토큰 박힌 https 주소 금지, 설계서 5-2).
# 출력되는 공개키 2개를 각 GitHub 계정 Settings → SSH and GPG keys → New SSH key 에 붙여넣으면 끝.
set -euo pipefail
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
for acct in 0824 ppk; do
  key="$HOME/.ssh/id_ed25519_github_$acct"
  [ -f "$key" ] || ssh-keygen -q -t ed25519 -N '' -C "luno-dev-vm-$acct" -f "$key"
done
if ! grep -q 'Host github-0824' "$HOME/.ssh/config" 2>/dev/null; then
  cat >> "$HOME/.ssh/config" <<'EOF'
Host github-0824
  HostName github.com
  User git
  IdentityFile ~/.ssh/id_ed25519_github_0824
  IdentitiesOnly yes
Host github-ppk
  HostName github.com
  User git
  IdentityFile ~/.ssh/id_ed25519_github_ppk
  IdentitiesOnly yes
EOF
fi
chmod 600 "$HOME/.ssh/config"
ssh-keyscan -t ed25519 github.com 2>/dev/null >> "$HOME/.ssh/known_hosts" && sort -u -o "$HOME/.ssh/known_hosts" "$HOME/.ssh/known_hosts"
git config --global user.name 'LUNO Agent'
git config --global user.email 'agent@lunotalk.invalid'
echo; echo "== dnjstjq0824-byte 계정에 등록할 공개키 =="; cat "$HOME/.ssh/id_ed25519_github_0824.pub"
echo; echo "== dnjstjqppk-dev 계정에 등록할 공개키 =="; cat "$HOME/.ssh/id_ed25519_github_ppk.pub"
echo; echo "등록 후 확인: ssh -T github-0824 ; ssh -T github-ppk  (\"successfully authenticated\" 가 나오면 OK)"
