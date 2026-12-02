# LUNO VM 러너 — GCP VM에서 24시간 프로젝트 봇 운영

설계서: [docs/GCP_LUNO_HERMES_BLUEPRINT.md](../../docs/GCP_LUNO_HERMES_BLUEPRINT.md). 집 PC 러너(`tools/pc-agent`)의 Linux·다중 CLI 판이다.

```
폰/웹 LUNO ──메시지(engine, mentions)──▶ LUNO 서버 ──작업 큐(luno_bot_jobs)
                                              ▲ 호스트 토큰 1개로 claim (VM → 서버, 바깥 방향 HTTPS만)
GCP VM luno-vm-agent ─ router(제어/작업) ─ queue(CLI별 1개 + 프로젝트 잠금) ─ executors(claude·gemini·codex·muse)
                     └ engine=auto → 헤르메스(hermes -z) → 127.0.0.1:8787 어댑터 → 구독 CLI
                     └ git: agent/<slug>/<engine>/<날짜>-<요약> 브랜치 커밋·푸시·PR → 프로젝트 봇 이름으로 회신
```

## 사람이 하는 일 (처음 한 번, 순서대로)

| # | 어디서 | 할 일 |
|---|---|---|
| 1 | GitHub | `bnmoeny` 원격 URL에 박힌 토큰 폐기 (설계서 1-3) |
| 2 | PC | 서버·웹 배포 승인 → `npm run deploy` |
| 3 | PC | `node tools\vm-agent\setup\provision-host.mjs` → 호스트 봇 `luno_host` + 토큰 파일 |
| 4 | VM | `gcloud compute ssh luno-dev-vm --zone asia-northeast3-a` → `sudo -iu agent` → `bash ~/luno/setup-clis.sh login` (브라우저 승인 4번) |
| 5 | VM | `bash ~/luno/vm-github-keys.sh` → 나온 공개키 2개를 각 GitHub 계정 SSH keys 에 등록 |
| 6 | VM | `bash ~/luno/sync-projects.sh clone /opt/luno-vm-agent/setup/projects.list` |
| 7 | PC | `powershell -ExecutionPolicy Bypass -File scripts\deploy-vm-agent.ps1` |
| 8 | 폰 | APK build 30 설치 → 프로젝트 봇 1:1방이 생겨 있음 → T1~T9 |

## 쓰는 법 (슬래시 명령 없이)

- **1:1방**: 그냥 말한다. `로그인 오류 고쳐줘` → 그 프로젝트에서 바로 작업.
- **단체방**: `@` 를 치면 방에 있는 프로젝트 봇 목록이 뜬다. 멘션된 봇만 답하고, 여러 명이면 멘션 순서대로 각자 작업.
- **엔진 칩**(입력창 위): `자동(헤르메스)` `Claude` `Gemini` `Codex` `Muse`. 기본은 자동.
- **버튼**: 진행 중 `⏹ 작업 중단`, 완료 `📄 변경 파일 보기` `🔄 Git 동기화`.
- **자연어 제어**(짧은 문장만): "작업 멈춰", "지금 상태 알려줘", "깃 동기화해줘", "뭐 바뀌었어?"
- **상태 배지**(방 제목 옆): 🟢 정상 4/4 · 🔴 재인증 필요 · ⚪ VM 꺼짐. 누르면 CPU·메모리·디스크·CLI 4개·유료 키 점검.

## 운영

| 상황 | 방법 |
|---|---|
| 새 프로젝트 추가 | VM `/workspace/projects/<폴더>` 에 클론(또는 `projects.list` 에 한 줄 + `sync-projects.sh clone`). 러너가 10분 안에 레지스트리에 넣고 봇 `@<slug>` 와 1:1방을 만든다. 이름·핸들·테스트 명령은 `/workspace/projects.registry.json` 에서 고친다(`"test": [["npm","test"]]`) |
| 쓰는 CLI 고르기 | VM `~agent/.config/luno-agent/vm-agent.json` 의 `"engines"`(예: `["muse"]`). 빠진 CLI는 실행·점검·배지·알림·엔진 칩에서 모두 빠진다. 바꾼 뒤 `sudo systemctl restart luno-vm-agent luno-hermes-adapter && sudo systemctl start luno-auth-watchdog` |
| CLI 세션 만료 | 알림방(`@luno_dev` 1:1방)에 `[재인증 필요] <CLI>` 가 온다 → VM 접속 → `sudo -iu agent` → `bash ~/luno/setup-clis.sh login <cli>` (1분) |
| 지금 점검 | `sudo systemctl start luno-auth-watchdog` (결과: `~agent/.local/state/luno-vm-agent/health.json`) |
| 로그 | `sudo tail -f /home/agent/.local/state/luno-vm-agent/agent.log`, `journalctl -u luno-vm-agent -f` |
| 재시작 | `sudo systemctl restart luno-vm-agent luno-hermes-adapter` |
| 비상 정지 | 폰 `⏹`/"작업 멈춰" → 관리자 킬스위치(`PUT admin/llm/kill`) → `sudo systemctl stop luno-vm-agent` |
| 호스트 토큰 | 30일 만료, 러너가 7일마다 스스로 갱신. 끊겼으면 3번(provision-host) → 7번(deploy) |
| VM 비용 | 크레딧 만료(2027-01-06) 전날 22:00 KST 자동 정지 예약(`luno-dev-credit-stop`). 계속 쓰려면 예약 해제 + 예산 알림 기준 변경 |

## 안전장치

- **0원**: 자식 프로세스 환경에서 종량제 키(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `META_API_KEY`, `GEMINI_API_KEY` 등)를 지우고, 러너 환경·셸 설정·systemd·프로젝트 `.env` 에 하나라도 있으면 실행을 거부한다(`src/executors/zero-cost-guard.mjs`, `scripts/verify-cli-auth.sh`). 헤르메스는 `127.0.0.1:8787` 만 부른다.
- **위험 옵션 거부**: `--dangerously-skip-permissions`, `--yolo`, `danger-full-access`, `--disable-sandbox` 등.
- **브랜치**: `agent/…` 에만 커밋·푸시. main 직접·강제 푸시 경로 없음. 금지 경로(`.env*`, 키 파일, `.github/workflows/**`)나 비밀값 패턴이 있으면 푸시하지 않는다.
- **동시성**: CLI별 1개(프로세스 내 큐 + 어댑터와 공유하는 파일 잠금), 프로젝트별 1개(`/workspace/locks/<slug>.lock`).
- **무한루프**: 서버가 사람 글만 작업으로 만들고, 봇 글의 멘션 메타데이터는 저장하지 않는다.

## 테스트

```
cd tools/vm-agent && node --test "test/*.test.mjs"     # 라우팅·가드·큐·잠금·git(로컬 origin)·어댑터
node --test scripts/agent_host.test.mjs               # 서버: 레지스트리·1:1·단체방·루프 차단·버튼·상태·토큰
```
