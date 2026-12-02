#!/usr/bin/env bash
# 0원 과금 감사 + 4대 CLI 구독 로그인 확인. 작업 사용자(agent)로 실행한다.
# 출력 마지막 줄은 JSON 한 줄(러너·워치독이 서버 상태 배지로 보낸다).
set -uo pipefail
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
CFG="$HOME/.config/luno-agent"
PAID='OPENAI_API_KEY|ANTHROPIC_API_KEY|META_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_GENAI_USE_VERTEXAI|OPENROUTER_API_KEY|ANTHROPIC_BASE_URL|OPENAI_BASE_URL'
UNSET=(); for k in ${PAID//|/ }; do UNSET+=(-u "$k"); done

# 1) 유료 키 스캔: 현재 환경, 셸 설정, systemd 유닛, 러너 설정, 프로젝트 .env
hits=0; found=()
while IFS= read -r line; do found+=("$line"); hits=$((hits+1)); done < <(
  env | grep -E "^($PAID)=" | cut -d= -f1 | sed 's/^/env:/'
  # 값이 있는 줄만 센다(KEY= 처럼 빈 자리표시는 키가 아니다, 예: ~/.hermes/.env 의 예시 줄).
  grep -lE "^\s*(export\s+)?($PAID)\s*=\s*[\"']?[^\"'[:space:]#]" /etc/environment "$HOME/.profile" "$HOME/.bashrc" \
    /etc/systemd/system/*.service /etc/systemd/system/*.d/*.conf "$CFG"/*.env "$HOME/.hermes/.env" \
    /workspace/projects/*/.env* 2>/dev/null
)
# 헤르메스는 VM 안 어댑터(127.0.0.1)만 불러야 한다. 다른 주소면 유료 경로로 보고 1건으로 센다.
hcfg="$HOME/.hermes/config.yaml"
if [ -f "$hcfg" ] && grep -E '^\s*base_url:' "$hcfg" | grep -vqE 'http://(127\.0\.0\.1|localhost):'; then
  found+=("hermes: base_url is not loopback ($hcfg)"); hits=$((hits+1))
fi
echo "유료 API 키 발견: ${hits}건"; for f in "${found[@]:-}"; do [ -n "$f" ] && echo "  - $f"; done

# 2) CLI 확인: 유료 키를 지운 환경에서 ping
run() { timeout 180 env "${UNSET[@]}" "$@" </dev/null 2>&1; }
claude_env=(); [ -f "$CFG/claude.env" ] && claude_env=("$(head -1 "$CFG/claude.env")")
tmp=$(mktemp -d); git -C "$tmp" init -q
declare -A st
check() {
  local name=$1; shift; local out t0=$SECONDS
  if out=$(cd "$tmp" && run "$@") && [ -n "$out" ]; then st[$name]=OAUTH_OK; else st[$name]=FAIL; fi
  printf '%-7s %-9s %3ss  %s\n' "$name" "${st[$name]}" $((SECONDS-t0)) "$(echo "$out" | tr '\n' ' ' | cut -c1-110)"
}
if [ ${#claude_env[@]} -gt 0 ]; then check claude env "${claude_env[0]}" claude -p "Reply with exactly: pong" --output-format text
else st[claude]=FAIL; echo "claude  FAIL      토큰 파일 없음 ($CFG/claude.env)"; fi
check gemini gemini -p "Reply with exactly: pong" --output-format json
check codex codex exec --skip-git-repo-check "Reply with exactly: pong"
check muse muse exec "Reply with exactly: pong"
rm -rf "$tmp"

ok=0; for c in claude gemini codex muse; do [ "${st[$c]}" = OAUTH_OK ] && ok=$((ok+1)); done
read -r cpu < <(top -bn1 | awk '/Cpu\(s\)/{print 100-$8}')
mem=$(free -m | awk '/Mem:/{printf "%d/%d", $3, $2}')
disk=$(df -h /workspace | awk 'NR==2{print $3"/"$2}')
printf '{"ok":%d,"total":4,"paid_keys":%d,"claude":"%s","gemini":"%s","codex":"%s","muse":"%s","cpu":"%s","mem_mb":"%s","disk":"%s","at":"%s"}\n' \
  "$ok" "$hits" "${st[claude]}" "${st[gemini]}" "${st[codex]}" "${st[muse]}" "$cpu" "$mem" "$disk" "$(date -Is)"
