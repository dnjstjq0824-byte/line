#!/usr/bin/env bash
# 4대 CLI + 헤르메스 설치와 구독 로그인. 작업 사용자(agent)로 실행한다.
#   bash setup-clis.sh install          — Claude Code, Gemini CLI, Codex CLI, Muse Code, pnpm, 헤르메스
#   bash setup-clis.sh login            — PO가 직접(브라우저 승인 4번, 각 1분)
#   bash setup-clis.sh login <cli>      — 하나만 다시(재인증 알림에 나오는 명령): claude|gemini|codex|muse
# 유료 API 키는 어디에도 저장하지 않는다(설계서 2-3). 로그인 뒤 verify-cli-auth.sh 로 확인.
set -euo pipefail
cd "$HOME"
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
CFG="$HOME/.config/luno-agent"
mkdir -p "$CFG" && chmod 700 "$CFG"
for k in OPENAI_API_KEY ANTHROPIC_API_KEY META_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENAI_USE_VERTEXAI OPENROUTER_API_KEY; do unset "$k"; done

hermes_config() {
  # 헤르메스의 모델 주소는 VM 안 어댑터(127.0.0.1)뿐. api_key 는 의미 없는 고정값(유료 키 아님).
  mkdir -p "$HOME/.hermes" && chmod 700 "$HOME/.hermes"
  cat > "$HOME/.hermes/config.yaml" <<'EOF'
model:
  default: claude
  provider: custom
  base_url: http://127.0.0.1:8787/v1
  api_key: local-noop
EOF
  chmod 600 "$HOME/.hermes/config.yaml"
}

install_all() {
  curl -fsSL https://claude.ai/install.sh | bash
  npm install -g @google/gemini-cli @openai/codex pnpm
  pnpm config set store-dir /workspace/.pnpm-store
  curl -fsSL https://dev.meta.ai/install.sh | bash
  # 설치 스크립트를 파일로 받아 실행(파이프 대신): 입력을 /dev/null 로 막아 묻는 단계를 건너뛴다.
  local hi; hi="$(mktemp)"
  if curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh -o "$hi"; then
    bash "$hi" --non-interactive </dev/null || echo "hermes 설치 실패(~/.hermes/logs/install.log) — auto는 Claude가 직접 계획합니다"
  fi
  rm -f "$hi"
  hermes_config
  mkdir -p "$HOME/.gemini"
  [ -f "$HOME/.gemini/settings.json" ] || echo '{"security":{"auth":{"selectedType":"oauth-personal"}}}' > "$HOME/.gemini/settings.json"
  for c in claude gemini codex muse pnpm hermes; do printf '%-7s %s\n' "$c" "$($c --version 2>&1 | head -1)"; done
  echo "INSTALL_DONE"
}

login_claude() {
  echo "== Claude == 나오는 주소를 열어 승인하고 코드를 붙여넣으세요. 마지막에 나오는 토큰(sk-ant-oat…)을 복사해 두세요."
  claude setup-token || true
  read -rsp "   방금 복사한 토큰 붙여넣기(화면에 안 보임): " tok; echo
  [[ "$tok" == sk-ant-oat* ]] || { echo "   토큰 형식이 아닙니다. 다시 실행하세요."; return 1; }
  (umask 077; printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$tok" > "$CFG/claude.env"); unset tok
  echo "   저장: $CFG/claude.env (권한 600)"
}
login_gemini() {
  echo "== Gemini == Google 로그인 주소를 열어 승인 → 코드 붙여넣기. 로그인되면 /quit (계정 없으면 바로 /quit)."
  NO_BROWSER=true gemini || true
}
login_codex() {
  echo "== Codex == 나오는 주소를 열고 화면의 코드를 입력하세요(ChatGPT 계정)."
  codex login --device-auth
  chmod 600 "$HOME/.codex/auth.json" 2>/dev/null || true
}
login_muse() {
  echo "== Muse == 나오는 주소를 열고 코드를 승인하세요(Meta 계정)."
  muse login
}

case "${1:-}" in
  install) install_all ;;
  hermes-config) hermes_config ;;
  login)
    case "${2:-all}" in
      all) login_claude; login_gemini; login_codex; login_muse ;;
      claude|gemini|codex|muse) "login_$2" ;;
      *) echo "login 뒤에는 claude|gemini|codex|muse" >&2; exit 2 ;;
    esac
    echo "LOGIN_DONE — 확인: bash ~/luno/verify-cli-auth.sh" ;;
  *) echo "사용법: $0 install | login [claude|gemini|codex|muse] | hermes-config" >&2; exit 2 ;;
esac
