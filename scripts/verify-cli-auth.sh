#!/usr/bin/env bash
# 0원 과금 감사 + CLI 구독 로그인 확인(vm-agent.json engines 만). 작업 사용자(agent)로 실행한다.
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
# PO가 승인한 크레딧 키(gemini-credit.key, *.env 아님): 위반으로 세지 않고 따로 알린다. Gemini 확인에만 넘긴다.
gemini_key=(); [ -f "$CFG/gemini-credit.key" ] && { gemini_key=("$(head -1 "$CFG/gemini-credit.key")"); echo "승인된 크레딧 키: gemini (GCP 크레딧, $CFG/gemini-credit.key)"; }

# 2) CLI 확인: 유료 키를 지운 환경에서 ping
run() { timeout 180 env "${UNSET[@]}" "$@" </dev/null 2>&1; }
claude_env=(); [ -f "$CFG/claude.env" ] && claude_env=("$(head -1 "$CFG/claude.env")")
tmp=$(mktemp -d); git -C "$tmp" init -q
declare -A st
# 이 VM이 쓰는 CLI(vm-agent.json 의 "engines", 없으면 4개 전부). 나머지는 OFF: 확인·집계·알림 안 함.
ENABLED=" $(node -e 'try{const c=require(process.argv[1]);const e=Array.isArray(c.engines)&&c.engines.length?c.engines:0;console.log((e||["claude","gemini","codex","muse"]).join(" "))}catch{console.log("claude gemini codex muse")}' "$CFG/vm-agent.json" 2>/dev/null || echo claude gemini codex muse) "
on() { [[ "$ENABLED" == *" $1 "* ]]; }
off() { st[$1]=OFF; printf '%-7s %-9s       사용 안 함(vm-agent.json engines)\n' "$1" OFF; }
check() {
  local name=$1; shift; local out t0=$SECONDS
  if out=$(cd "$tmp" && run "$@") && [ -n "$out" ]; then st[$name]=OAUTH_OK; else st[$name]=FAIL; fi
  printf '%-7s %-9s %3ss  %s\n' "$name" "${st[$name]}" $((SECONDS-t0)) "$(echo "$out" | tr '\n' ' ' | cut -c1-110)"
}
if ! on claude; then off claude
elif [ ${#claude_env[@]} -gt 0 ]; then check claude env "${claude_env[0]}" claude -p "Reply with exactly: pong" --output-format text
else st[claude]=FAIL; echo "claude  FAIL      토큰 파일 없음 ($CFG/claude.env)"; fi
if ! on gemini; then off gemini
elif [ ${#gemini_key[@]} -gt 0 ]; then check gemini env "${gemini_key[0]}" gemini -p "Reply with exactly: pong" --output-format json --skip-trust
else check gemini gemini -p "Reply with exactly: pong" --output-format json --skip-trust; fi
if on codex; then check codex codex exec --skip-git-repo-check "Reply with exactly: pong"; else off codex; fi
if on muse; then check muse muse exec "Reply with exactly: pong"; else off muse; fi
rm -rf "$tmp"

ok=0; total=0; for c in claude gemini codex muse; do on "$c" && total=$((total+1)); [ "${st[$c]}" = OAUTH_OK ] && ok=$((ok+1)); done
read -r cpu < <(top -bn1 | awk '/Cpu\(s\)/{print 100-$8}')
mem=$(free -m | awk '/Mem:/{printf "%d/%d", $3, $2}')
disk=$(df -h /workspace | awk 'NR==2{print $3"/"$2}')
printf '{"ok":%d,"total":%d,"paid_keys":%d,"claude":"%s","gemini":"%s","codex":"%s","muse":"%s","cpu":"%s","mem_mb":"%s","disk":"%s","at":"%s"}\n' \
  "$ok" "$total" "$hits" "${st[claude]}" "${st[gemini]}" "${st[codex]}" "${st[muse]}" "$cpu" "$mem" "$disk" "$(date -Is)"
