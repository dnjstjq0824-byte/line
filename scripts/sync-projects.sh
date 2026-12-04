#!/usr/bin/env bash
# 프로젝트 이관(설계서 5장, Phase 4).
#   VM(agent): bash sync-projects.sh clone projects.list   git 프로젝트를 /workspace/projects/ 에 클론 + 레지스트리 등록
#   PC(WSL):   bash scripts/sync-projects.sh rsync-cmds projects.list   git 아닌 프로젝트·.env 옮길 명령 출력(실행은 사람이)
# projects.list 한 줄: <slug>|<표시 이름>|<PC 폴더명>|<git 원격 또는 ->|<main 브랜치>
#   예) luno_dev|LUNO|line|git@github-0824:dnjstjq0824-byte/line.git|main
# GitHub 주소는 SSH 별칭(github-0824, github-ppk)만 쓴다. 토큰이 박힌 https 주소는 거부한다.
set -euo pipefail
MODE="${1:-}"; LIST="${2:-}"
[ -f "$LIST" ] || { echo "사용법: $0 clone|rsync-cmds <projects.list>" >&2; exit 2; }
ROOT=/workspace/projects
REG=/workspace/projects.registry.json
VM=luno-dev-vm; ZONE=asia-northeast3-a
PC_ROOT="${PC_ROOT:-/mnt/c/Users/dnjst/Desktop/project}"
EXCLUDES=(--exclude node_modules --exclude .nuxt --exclude .output --exclude dist --exclude build --exclude .next
  --exclude .dart_tool --exclude .gradle --exclude .cache --exclude venv --exclude .venv --exclude __pycache__ --exclude target)

register() { # slug name dir main
  # 클론보다 먼저 부른다: 러너의 폴더 자동 발견이 클론 중인 폴더를 다른 이름(@폴더명)으로 먼저 잡지 않게.
  # 같은 폴더를 가진 다른 항목(자동 발견된 것)은 archived + duplicate_of 로 돌린다(서버는 봇을 지우지 않는다).
  [ -f "$REG" ] || echo '{ "projects": [] }' > "$REG"
  jq --arg s "$1" --arg n "$2" --arg d "$3" --arg m "$4" \
    '.projects |= map(if (.dir // .slug) == $d and .slug != $s then .status = "archived" | .duplicate_of = $s else . end)
     | if any(.projects[]; .slug == $s) then . else .projects += [{slug:$s, display_name:$n, dir:$d, main_branch:$m, status:"idle", test:[]}] end' \
    "$REG" > "$REG.tmp" && mv "$REG.tmp" "$REG"
}

while IFS='|' read -r slug name dir remote main; do
  [[ -z "$slug" || "$slug" == \#* ]] && continue
  if [[ "$remote" =~ ://[^/@]+@ ]]; then echo "✖ $slug: 원격 주소에 자격 정보가 들어 있어 거부합니다" >&2; continue; fi
  case "$MODE" in
    clone)
      if [ "$remote" = "-" ]; then echo "- $slug: git 원격 없음 → PC에서 rsync-cmds 로 옮기세요"; register "$slug" "$name" "$dir" "${main:-main}"; continue; fi
      register "$slug" "$name" "$dir" "${main:-main}"
      if [ -d "$ROOT/$dir/.git" ]; then git -C "$ROOT/$dir" fetch --quiet origin && echo "✓ $slug: 이미 있음(fetch)";
      else git clone --quiet "$remote" "$ROOT/$dir" && echo "✓ $slug: 클론 완료"; fi ;;
    rsync-cmds)
      echo "# $slug ($dir)"
      if [ "$remote" = "-" ]; then
        echo "rsync -az ${EXCLUDES[*]} --exclude .git -e 'gcloud compute ssh --zone $ZONE' \"$PC_ROOT/$dir/\" $VM:/tmp/luno-import/$dir/"
      fi
      for f in "$PC_ROOT/$dir"/.env "$PC_ROOT/$dir"/.env.* "$PC_ROOT/$dir"/.dev.vars; do
        [ -f "$f" ] || continue; case "$f" in *.example|*.sample|*.template) continue ;; esac
        echo "gcloud compute scp \"$f\" $VM:/tmp/luno-import/$dir/ --zone $ZONE"
      done ;;
    *) echo "모드는 clone 또는 rsync-cmds" >&2; exit 2 ;;
  esac
done < "$LIST"
[ "$MODE" = "rsync-cmds" ] && echo "# VM에서: sudo rsync -a /tmp/luno-import/ $ROOT/ && sudo chown -R agent:agent $ROOT && find $ROOT -name '.env*' -exec chmod 600 {} + && sudo rm -rf /tmp/luno-import"
exit 0
