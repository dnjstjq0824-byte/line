# GCP 24시간 무인 원격 개발 시스템 설계서 (Phase 1)

작성 2026-12-02 · 상태: **PO 승인 대기** (이 문서 승인 전에는 인프라·코드 변경 없음)
근거: 작업 지시서 "GCP 무료 크레딧 기반 24시간 무인 원격 개발 시스템 구축" Phase 1

---

## 0. 한눈에 보기

- **지금 있는 것:** 폰 LUNO → LUNO 서버의 봇 작업 큐 → 집 PC 러너(`tools/pc-agent`)가 가져가서 Muse로 작업. 집 PC가 꺼지면 멈춘다.
- **만들 것:** 같은 큐를 **GCP VM 러너**가 가져가게 한다. 프로젝트마다 봇 유저 1명(`@<handle>`), 1:1방·단체방, 슬래시 없는 UI(엔진 칩·`@` 팝업·인라인 버튼·상태 배지), 4개 CLI(Claude·Gemini·Codex·Muse) + 헤르메스.
- **설계 핵심 3가지**
  1. **터널 없이 간다.** 지금 러너가 이미 "VM → 서버" 바깥 방향 HTTPS로 작업을 가져가는 구조다. VM에 열린 포트가 하나도 필요 없다. `cloudflared`는 넣지 않는 것을 권장한다(8장 결정 D2).
  2. **누가 응답할지는 서버가, 무엇을 할지는 VM이 정한다.** 사람이 보낸 메시지만, 그리고 멘션된 봇(1:1방은 그 봇)에게만 서버가 작업을 만든다. 봇이 쓴 글은 어떤 `@`가 들어 있어도 작업이 되지 않는다(무한루프 차단).
  3. **유료 API 키 0개.** 모든 LLM 호출은 구독 로그인 CLI로만 한다. 헤르메스도 VM 안 `127.0.0.1` 어댑터를 거쳐 그 CLI를 부른다.
- **PO가 정해야 할 것 8가지는 8장에 있다.** 특히 **GCP 크레딧이 2027-01-06에 끝난다**(남은 기간 35일). 그 뒤 VM은 실제 요금(월 약 19~21만원 추정)이 나간다.

---

## 1. 현행 환경 감사

### 1-1. 로컬 프로젝트 목록 (`C:\Users\dnjst\Desktop\project`, 2026-12-02 실측)

- 용량: `node_modules`·`.nuxt`·`.output`·`dist`·`build`·`.next`·`.git`·`.dart_tool`·`target`·`venv`·`.gradle`·`.cache` 제외, MB.
  `*` 표시는 시간 문제로 git 추적 파일 합계로 쟀다(실제 폴더는 이보다 조금 크다).
- 미커밋: `git status --porcelain` 줄 수(추적 안 된 파일 포함). `.env`: 깊이 3까지 `.env`, `.env.*`, `.dev.vars` 개수(`.example` 제외).
- 핸들 규칙(서버 실측): `^[a-z0-9_.]{3,20}$`, 예약어 `admin`·`luno`·`luno_notice`, `peer` 접두사 금지. **대문자·하이픈 불가** → 지시서 예시 `@projA`는 쓸 수 없다.

| # | 폴더 | 제안 `@핸들` | 용량 | Git 원격 (계정) | 브랜치 | 미커밋 | `.env` | 이관 방식 | 비고 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | line | `luno_dev` | 998 | line (0824-byte) | main | 0 | 0 | git | **`luno`는 예약 핸들**(결정 D5) |
| 2 | AImusic | `aimusic` | 1002 | aimusic (0824-byte) | feat/playlist-player-rebuild-20261127 | 1 | 2 | git + .env | 기능 브랜치에 있음 |
| 3 | Wholesale | `wholesale` | 3 | Wholesale (ppk-dev) | main | 0 | 0 | git | |
| 4 | all-on-one_travel_app | `alltravel` | 217 | all_in_one_travel (0824-byte) | main | 0 | 0 | git | getfortrip 후보? |
| 5 | appmarket | `appmarket` | 37 | appmarket (0824-byte) | main | 1 | 2 | git + .env | |
| 6 | blog | `treelog` | 20 | treelog (0824-byte) | main | 1 | 1 | git + .env | |
| 7 | bnmoeny | `bnone` | 67 | bnone (0824-byte) | main | 0 | 0 | git | **⚠ 원격 URL에 GitHub 토큰이 그대로 박혀 있음**(1-3) |
| 8 | booking company | `booking` | 9 | company (0824-byte) | main | 0 | 1 | git + .env | 폴더명에 공백 |
| 9 | cashnote | `cashnote` | 30 | cashnote (0824-byte) | master | 0 | 0 | git | |
| 10 | cloud | `cloudscanner` | 32 | cloudscanner (0824-byte) | main | 0 | 0 | git | |
| 11 | comfore.co.kr | `comfore` | 1 | 없음 | - | - | 0 | rsync | git 아님 |
| 12 | danggun | `dangun` | 26 | dangun (0824-byte) | main | 0 | 0 | git | |
| 13 | delivery | `delivery` | 4 | 없음 | - | - | 0 | rsync | git 아님 |
| 14 | douyin | `douyin` | 9 | **원격 없음** | master | 120 | 0 | rsync 또는 원격 생성 후 git | 미커밋 120 |
| 15 | facebook | `facebook` | 43 | facebook (ppk-dev) | master | 0 | 0 | git | |
| 16 | glowscan | `glowscan` | 14 | **원격 없음** | master | 14 | 0 | rsync 또는 원격 생성 후 git | |
| 17 | grab | `grab` | 2 | **원격 없음** | 커밋 없음 | 0 | 1 | rsync | |
| 18 | housing | `cheongyak` | 21 | cheongyak-scanner (ppk-dev) | master | 0 | 1 | git + .env | |
| 19 | instagram | `instagram` | 24 | instagram (ppk-dev) | main | 98 | 0 | git(커밋 먼저) | 미커밋 98 |
| 20 | item | `items` | 19 | items (0824-byte) | main | 0 | 0 | git | |
| 21 | line-app13 | - | 171 | 없음 | - | - | 0 | **제외 제안** | LUNO 빌드 사본 |
| 22 | line-fcm | - | 55 | 없음 | - | - | 0 | **제외 제안** | LUNO 부속 |
| 23 | marketing | `marketing` | 363 | marketing (0824-byte) | main | 0 | 0 | git | 소문 마케팅 엔진 후보? |
| 24 | op.gg | `lol` | 80 | lol (0824-byte) | master | 0 | 1 | git + .env | |
| 25 | openmarket | `openmarket` | 396 | openmarket (ppk-dev) | main | 1 | 1 | git + .env | |
| 26 | openmarket_extracted | - | 2 | 없음 | - | - | 0 | **제외 제안** | 압축 해제 사본 |
| 27 | ota | `otahub` | 331 | ota-hub (ppk-dev) | main | 0 | 1 | git + .env | |
| 28 | ott | `ott` | 45 | ott (ppk-dev) | main | 0 | 0 | git | |
| 29 | propetyscanner | `propertyscan` | 2 | **원격 없음** | master | 3 | 0 | rsync 또는 원격 생성 후 git | |
| 30 | saju | `saju` | 728 | 없음 | - | - | 0 | rsync | git 아님, 큼 |
| 31 | searchengine | `openportal` | 15* | openportal (0824-byte) | main | 0 | 0 | git | |
| 32 | subscout | `subscout` | 2* | subscout (0824-byte) | main | 0 | 1 | git + .env | |
| 33 | tarot | `tarot` | 2* | tarot-scanner (ppk-dev) | master | 0 | 0 | git | |
| 34 | twitter | `twitter` | 1* | twitter (ppk-dev) | main | 0 | 0 | git | |
| 35 | video | `video` | 3* | video (ppk-dev) | master | 0 | 0 | git | |
| 36 | weather | `weather` | 1* | weatherscanner (ppk-dev) | main | 2 | 0 | git + .env 확인 | |
| 37 | webtoon | `webtoon` | 240 | 없음 | - | - | 0 | rsync | 안에 ai-story-platform |
| 38 | wiki | `wiki` | 1* | wiki (0824-byte) | master | 0 | 0 | git | |
| 39 | 새 폴더 | - | 0 | - | - | - | 0 | **제외** | 빈 폴더 |

요약: 폴더 39개 중 이관 대상 35개(git 27, 원격 없음/비git 8), 제외 제안 4개. 소스 합계 약 5GB. `.env` 류 파일 12개(10개 프로젝트).
GitHub 계정이 **두 개**(`dnjstjq0824-byte`, `dnjstjqppk-dev`)라 VM은 두 계정 모두에 접근할 수 있어야 한다(5-2).

### 1-2. LUNO 코드베이스: 이미 있는 것과 바꿀 것

| 영역 | 지금 (실측 위치) | 이번에 바꿀 것 |
|---|---|---|
| 봇 계정 | `kind='bot'` 유저, 관리자 발급, 핸들 규칙 공유 (`scripts/cf_worker.js` `handleRuleError`) | 프로젝트 레지스트리 동기화 API로 봇을 자동 발급·갱신 (S1) |
| 작업 큐 | `luno_bot_jobs` + `POST bot/jobs/claim`·`complete` (pull 방식, 러너가 가져감) | 그대로 재사용. 작업에 `engine` 필드 추가 |
| 1:1방 라우팅 | `/`로 시작하는 글 또는 봇 메시지에 **답장**일 때만 작업 생성 (`routeBotCommands`) | 봇과의 1:1방에서는 **슬래시 없는 일반 문장도** 작업 생성 (S2) |
| 단체방 | 생성·초대(`POST conversations/:id/members`)·내보내기(`DELETE …/members/:uid`)·역할 API 있음 | 프로젝트 봇 체크박스로 단체방 개설 + 자동 허용목록 (S3) |
| 멘션 | 서버는 `metadata.mentions`를 받아 방 멤버로 걸러냄. **웹·앱 모두 `@` 입력 팝업 없음** | 웹·앱에 `@` 팝업 추가 (C2) |
| 무한루프 차단 | `routeBotCommands`는 작성자가 봇이면 거부. `routeBotMentions`는 허용목록에만 의존(봇은 허용목록에 없어서 결과적으로 막힘) | 두 경로 모두 **작성자 `kind`가 사람이 아니면 즉시 반환**을 명시 + 테스트 (S4) |
| 봇 토큰 범위 | 토큰 발급 때 방 목록을 고정(`rooms_json`) | 새 단체방에 넣을 때마다 토큰을 다시 발급하지 않도록 "봇이 멤버이고 허용목록에 있는 방" 범위로 변경 (S3) |
| 상태 표시 | 러너가 claim마다 ready/busy 보고 → `bot.presence` 방송, 웹 `PcAgentBar.vue`·앱 `pc_agent_bar.dart` | VM 상태(CPU·RAM·디스크·CLI 인증·유료 키 점검)를 함께 보고 → 헤더 신호등 배지 + 팝업 (S6, C4) |
| 제어 | `/stop`·`/diff`·`/git` 같은 슬래시 명령, 입력창 위 명령 칩 4개 | 말풍선 인라인 버튼(중단·변경 파일·Git 동기화) + 엔진 칩 5개 + 자연어 (S5, C1, C3) |
| 러너 | `tools/pc-agent` (Windows, Muse 전용, `agent.mjs` 763줄) | `tools/vm-agent` 새로 작성(Linux, 4개 CLI + 헤르메스). git·안전장치·큐 모듈은 옮겨 쓰고 새 파일은 50~80줄 규칙 |

### 1-3. 감사 중 발견한 문제 (작업 전 처리 필요)

1. **[보안] `bnmoeny` 폴더의 git 원격 URL에 GitHub 개인 토큰(`ghp_…`)이 평문으로 들어 있다.** `git remote -v`만 해도 보이고, 이대로 VM에 복사하면 퍼진다.
   조치(PO): GitHub → Settings → Developer settings에서 그 토큰 **폐기** → `git -C bnmoeny remote set-url origin https://github.com/dnjstjq0824-byte/bnone.git`.
2. **`@luno` 핸들은 서버 예약어라 만들 수 없다.** `luno_dev`로 하거나, 관리자 소유 봇에 한해 예약을 풀어야 한다(결정 D5).
3. **원격 없는 git 저장소 4개(douyin·glowscan·grab·propetyscanner)와 미커밋이 많은 2개(douyin 120, instagram 98).** GitHub를 기준(SSOT)으로 삼으려면 PO가 커밋·원격 생성 여부를 정해야 한다. 정하기 전까지는 rsync로 옮기고 VM에서는 읽기 위주로 쓴다.
4. **Muse Windows 샌드박스 문제(S0)는 VM에서 사라질 가능성이 크다.** 지금 집 PC에서는 Muse가 셸을 못 써서 테스트를 못 돌린다(`tools/pc-agent/README.md` S0). Linux는 `bubblewrap` 샌드박스라 이 경로를 타지 않는다. Phase 2에서 실측으로 확인한다.
5. **GCP 크레딧 만료 2027-01-06.** 아래 3장 비용 참조.

---

## 2. 전체 구조와 흐름

```
 폰/웹 LUNO 앱
   │ ① 메시지 + metadata { mentions[], engine }  (HTTPS / WebSocket)
   ▼
 LUNO 서버 (Cloudflare Worker + D1 + Durable Object)
   │ ② 라우팅: 작성자=사람? 허용목록? 1:1이면 그 봇, 단체방이면 멘션된 봇만
   │    → luno_bot_jobs 에 봇별 작업 1건씩 (멘션 순서 보존)
   │
   │ ③ VM 러너가 5~20초마다 claim (VM → 서버, 바깥 방향 HTTPS만. 터널·열린 포트 없음)
   ▼
 GCP VM (asia-northeast3, Ubuntu 24.04)
   ├ luno-vm-agent (systemd)
   │   ├ router   : 제어 의도(중단/상태/동기화/diff) vs 작업, engine 분기
   │   ├ queue    : CLI별 동시 1개 + 프로젝트 폴더 락(flock)
   │   ├ executors: claude / gemini / codex / muse  ← zero-cost-guard 통과 후 실행
   │   └ git      : agent/<slug>/<engine>/<날짜>-<요약> 브랜치 커밋·푸시
   ├ hermes-adapter (systemd, 127.0.0.1:8787 전용)
   │   └ OpenAI 호환 /v1/chat/completions → 구독 CLI 헤드리스 호출
   ├ hermes-agent : engine=auto 일 때 계획·분해·검증 담당, 모델 주소는 127.0.0.1:8787 만
   └ auth-watchdog (systemd timer, 1시간) : CLI 로그인 상태·유료 키 0건 점검 → 서버에 보고
   │
   │ ④ 진행 상황·결과를 해당 프로젝트 봇 이름으로 방에 회신 (+ 인라인 버튼)
   ▼
 LUNO 방에 @<프로젝트> 봇이 답장 → 앱에 표시
```

### 2-1. 메시지 하나의 처리 순서

1. 앱이 보낼 때 `metadata.engine`(`auto`|`claude`|`gemini`|`codex`|`muse`, 기본 `auto`)과 `metadata.mentions`(사용자 id 목록, 팝업에서 고른 순서)를 싣는다.
2. 서버가 작업을 만든다.
   - 작성자 `kind`가 `bot`이면 **어떤 경우에도 작업 없음**(T6).
   - 1:1방(사람 1 + 프로젝트 봇 1): 멘션 없이 일반 문장이면 그 봇에게 작업 1건.
   - 단체방: 멘션된 봇에게만, 멘션 순서대로 1건씩. 멘션 없는 글과 `@all`은 작업을 만들지 않는다.
   - 인라인 버튼 누름: 대상 봇에게 `control` 작업 1건(`stop`·`diff`·`sync`·`status`).
3. VM 러너가 가져가서 나눈다.
   - 짧은 문장의 제어 의도("작업 멈춰", "지금 상태 알려줘", "깃 동기화해줘")는 **규칙 기반**으로 먼저 잡는다(LLM 호출 없음, 구독 사용량 절약). 30자가 넘거나 애매하면 일반 작업으로 처리한다.
   - 일반 작업은 `engine`에 맞는 실행기로 간다. `auto`면 헤르메스로 간다.
4. 큐: 같은 CLI는 한 번에 1개, 같은 프로젝트 폴더도 한 번에 1개. 다른 프로젝트·다른 CLI는 동시에 돈다.
5. 실행 중에는 2분마다 진행 말풍선을 고친다(`[⏹ 작업 중단]` 버튼 포함). 끝나면 커밋 해시·변경 파일 요약과 `[📄 변경 파일 보기]` `[🔄 Git 동기화]` 버튼을 붙여 보낸다.
6. 단체방 작업이면 최근 대화 30개(서버 sync API로 다시 읽음)를 요약해 지시문 앞에 넣는다.

### 2-2. 헤르메스(engine=auto) 구조

- 헤르메스 에이전트의 모델 주소를 `provider: custom`, `base_url: http://127.0.0.1:8787/v1`로 고정한다. 어댑터는 `127.0.0.1`에만 묶여 외부에서 닿지 않는다.
- 어댑터는 받은 대화를 구독 CLI의 **텍스트 전용 헤드리스 호출**로 바꿔 답을 돌려준다(기본: Claude, 실패 시 Gemini). 이 호출에서는 CLI가 파일·셸 도구를 쓰지 않게 한다.
- 헤르메스가 하는 일은 **계획 → 하위 작업 분해 → 엔진 선택 → 결과 검증**이다. 실제 코드 수정은 각 CLI 실행기가 큐를 거쳐 한다. 같은 일을 두 에이전트가 동시에 고치는 일이 없게 하기 위해서다.
- 주의: 헤르메스는 설정에 "API 키" 칸을 요구한다. 여기에는 의미 없는 고정 문자열(`local-noop`)을 `~/.hermes/config.yaml`에만 넣고, `OPENAI_API_KEY` 환경변수로는 넣지 않는다. zero-cost-guard는 "키 칸이 있으면 base_url이 반드시 127.0.0.1"을 검사한다.
- 헤르메스 설치·설정 키 이름은 Phase 2에서 공식 문서와 실제 설치본으로 확인한 뒤 확정한다.

### 2-3. 0원 강제 장치 (zero-cost-guard)

| 층 | 하는 일 |
|---|---|
| 실행 직전 | 자식 프로세스 환경에서 `OPENAI_API_KEY`·`ANTHROPIC_API_KEY`·`META_API_KEY`·`GEMINI_API_KEY`·`GOOGLE_API_KEY`·`GOOGLE_GENAI_USE_VERTEXAI`·`OPENROUTER_API_KEY`·`ANTHROPIC_BASE_URL`·`OPENAI_BASE_URL` 등을 **지우고** 시작. 원래 환경에 있으면 실행 거부 + 알림 |
| 설치 점검 | `/etc/environment`, `~/.bashrc`·`~/.profile`, systemd 유닛·drop-in, 각 프로젝트 `.env`, CLI 설정 파일을 훑어 위 이름 발견 시 FAIL (워치독이 1시간마다) |
| 네트워크 | VM 방화벽 바깥 방향 차단 목록에 유료 API 주소를 넣는 방식은 CLI 자체 통신(같은 도메인일 수 있음)과 겹쳐 **쓰지 않는다**. 대신 환경 키 0건 + CLI 로그인 방식 확인(구독 OAuth인지)으로 보장 |
| 보고 | 상태 배지 팝업에 "유료 API 키 0건" 결과와 마지막 점검 시각 표시 |

### 2-4. 무한루프 차단 (서버 측, 3중)

1. 작업 생성 함수 맨 앞에서 작성자 `kind !== 'user'`면 반환(봇 글은 멘션이 있어도 무시).
2. 봇 토큰으로 보낸 글의 `metadata.mentions`는 서버가 저장 전에 지운다(본문에 `@projb` 글자가 있어도 메타데이터 멘션이 아니다).
3. 봇별 일일 작업 한도(이미 있는 `botQuotaOk`)를 마지막 안전망으로 유지.

---

## 3. GCP VM 사양과 비용

| 항목 | 지시서 안 | 권장 |
|---|---|---|
| 리전 | asia-northeast3 (서울) | 같음 |
| 머신 | e2-standard-4 (4 vCPU / 16GB) | 같음. CLI 4개 + 헤르메스(Python) + 빌드를 동시에 돌리려면 필요 |
| OS | Ubuntu 24.04 LTS x86_64 | 같음 |
| 디스크 | 200GB pd-balanced | **100GB로 시작**. 소스 약 5GB + pnpm 공용 저장소 + Flutter/Android SDK(약 15GB) + Docker로 충분. 디스크는 운영 중 늘릴 수 있지만 줄일 수 없다 |
| 외부 IP | - | 임시 IP(바깥 방향 통신용). 고정 IP 불필요(들어오는 연결 없음) |
| 스왑 | 4GB+ | 8GB |

**월 비용 추정**(서울 리전 공개 단가 기준 추정치, Phase 2에서 가격 계산기로 확정):
- e2-standard-4 상시: 약 $115~120
- 디스크: 100GB 약 $13 / 200GB 약 $27
- 임시 외부 IPv4: 약 $4
- **합계 약 $135(100GB) ~ $150(200GB) / 월 ≈ 19~21만원**

**크레딧과의 관계:** 크레딧(약 40만원)은 **2027-01-06 만료**. 이미 돌고 있는 TURN VM(e2-small)도 크레딧을 쓴다. 12월 초에 VM을 켜면 만료 전까지는 크레딧으로 충분하지만, **만료 다음 날부터 실제 카드 결제**가 된다. 기존 예산 차단 장치(`budget-stop`)는 실결제 1천원에서 결제를 끊으므로, 만료 후에는 VM이 사실상 멈춘다. → 결정 D1.

---

## 4. 4개 CLI 헤드리스 구독 인증 계획 (Phase 2에서 실측 후 확정)

| CLI | 인증 방법 | 확인할 것 | 검증 명령 |
|---|---|---|---|
| Claude Code | 로컬에서 `claude setup-token` → VM에 `CLAUDE_CODE_OAUTH_TOKEN`(systemd 비밀 파일, 권한 600) | `ANTHROPIC_API_KEY` 없음. 토큰 방식이라 자격 파일 동시 갱신 충돌 없음 | `claude -p "ping"` |
| Gemini CLI | VM에서 Google 계정 로그인(`~/.gemini/oauth_creds.json`) — 브라우저가 없으므로 표시되는 주소를 폰/PC에서 열어 승인 | `GEMINI_API_KEY`·`GOOGLE_GENAI_USE_VERTEXAI` 없음. 무료 할당량 한도 | `gemini -p "ping" --output-format json` |
| Codex CLI | `codex login --device-auth` (기기 코드) | `OPENAI_API_KEY` 없음, `~/.codex/auth.json` 권한 600 | `codex exec "ping"` |
| Muse Code | Linux 설치 스크립트 → `muse login`(기기 OAuth) | `META_API_KEY` 없음, `bubblewrap` 샌드박스 동작, **셸 도구 실행 가능 여부**(1-3의 4번) | `muse exec "ping"` |

- 브라우저 승인 단계는 `scripts/setup-clis.sh`가 "이 주소를 열고 이 코드를 넣으세요" 한 줄씩 출력하고, PO가 완료하면 다음으로 넘어간다.
- 지시서의 각 CLI 명령·옵션은 버전마다 다를 수 있어 **설치된 버전의 `--help`로 실측해 확정**한다. 맞지 않는 옵션은 그대로 보고한다.
- 쓰기 권한이 필요한 실행(코드 수정)은 각 CLI의 샌드박스/승인 모드를 "작업 폴더 안 쓰기만 허용"으로 맞춘다. 전체 권한 우회 옵션(`--yolo`, `--dangerously-…`, 샌드박스 끄기)은 실행기가 거부한다(지금 러너와 같은 원칙).
- **약관상 주의:** 구독 CLI는 본인 사용 전제다. 프로젝트 봇은 지금처럼 **PO 계정만 허용목록**에 두고 다른 LUNO 사용자가 부를 수 없게 유지한다.

---

## 5. 동기화와 비밀값 이관

### 5-1. 기준(SSOT)은 GitHub

```
 로컬 PC ──push main──▶ GitHub ◀──push agent/…── GCP VM
         ◀──pull───────        ───fetch────▶
```
- VM은 **`agent/<slug>/<engine>/<YYYYMMDD>-<요약>` 브랜치에만** 커밋·푸시한다. `main` 직접 푸시·강제 푸시는 실행기가 막는다.
- 작업 시작 전 VM은 항상 `git fetch` 후 최신 `main`에서 새 worktree를 만든다. 그래서 PC에서 main을 고쳐도 충돌이 나지 않는다.
- 병합은 GitHub PR로 한다(VM이 `gh pr create`로 PR을 만들고, 회신에 PR 링크). 병합 버튼을 LUNO에 둘지는 결정 D6.
- `[🔄 Git 동기화]` 버튼 = 그 작업 브랜치에 main을 다시 받아오고(rebase가 깨끗할 때만) 푸시. 충돌이면 하지 않고 파일 목록을 보고한다.

### 5-2. GitHub 접근

- 계정 2개라 SSH 키 2개를 VM에서 만들어 각 계정에 등록하고 `~/.ssh/config`에 별칭을 둔다(`github-0824`, `github-ppk`). 저장소마다 키를 등록하는 방식(39개)보다 간단하다.
- 원격 URL에 토큰을 넣는 방식은 쓰지 않는다(1-3의 1번 같은 사고 방지).

### 5-3. git이 아닌 프로젝트와 `.env`

- `scripts/sync-projects.sh`가 git 프로젝트는 클론, 나머지는 PC에서 실행할 rsync 명령(제외: `node_modules`, `.nuxt`, `.output`, `dist`, `build`, `.next`, `.dart_tool`, `.gradle`, `.cache`, `venv`)을 출력한다.
  Windows에는 rsync가 없으므로 WSL(설치 확인됨) 안에서 실행하거나 `gcloud compute scp --recurse`를 쓴다.
- `.env` 12개는 git에 넣지 않고 `gcloud compute scp`로 개별 전송 → VM에서 `chmod 600`. 각 CLI 실행기는 `.env*`를 수정 금지 경로로 두고, 결과 보고에서 비밀값 패턴을 가린다(지금 러너의 `guards.mjs` 재사용).
- `.env` 안에 위 유료 LLM 키 이름이 있으면 zero-cost-guard가 그 프로젝트 실행을 막고 보고한다(키를 빼거나 이름을 바꿀지는 PO 결정).

---

## 6. 구현 범위 (Phase 2~5, 승인 후)

### 6-1. 서버 (`scripts/cf_worker.js` + 테스트)

| ID | 내용 |
|---|---|
| S1 | 프로젝트 레지스트리 동기화 API: VM의 `projects.registry.json`을 받아 봇 유저 생성·이름 변경·비활성(삭제는 안 함). 호출은 "호스트 토큰"(관리자가 한 번 발급, 이 API만 가능)으로만 |
| S2 | 봇과의 1:1방(허용된 사람 작성)에서는 슬래시 없는 일반 문장도 작업 생성. 기존 `/명령`은 당분간 계속 동작 |
| S3 | 허용된 사람이 자기 프로젝트 봇들로 단체방을 만들거나 초대하면 그 방을 자동 허용. 봇 토큰 범위를 "멤버이면서 허용된 방"으로 |
| S4 | 작성자가 사람이 아닐 때 작업 생성 금지를 명시, 봇 글의 멘션 메타데이터 제거 |
| S5 | `metadata.engine` 저장·작업 전달, 인라인 버튼 API(`POST conversations/:id/bot-actions`) → `control` 작업 |
| S6 | VM 상태 보고(CPU·RAM·디스크·CLI 4개 인증·유료 키 점검 결과) 저장 + `GET agent/host` + 방송 |

### 6-2. 앱 (웹 `apps/user-web` + Flutter `mobile/flutter_app`)

| ID | 내용 |
|---|---|
| C1 | 프로젝트 봇 방에서 입력창 위 엔진 칩 5개 `[자동(헤르메스)] [Claude] [Gemini] [Codex] [Muse]`, 기본 자동, 방마다 마지막 선택 기억 |
| C2 | `@` 입력 시 방 멤버 중 프로젝트 봇 팝업 → 탭하면 삽입, 고른 순서대로 `mentions` |
| C3 | 말풍선 인라인 버튼: 진행 중 `[⏹ 작업 중단]`, 완료 `[📄 변경 파일 보기]` `[🔄 Git 동기화]` |
| C4 | 헤더 신호등 배지 `🟢 4/4 정상` / `🔴 재인증 필요` + 탭하면 상세 팝업 |
| C5 | "새 단체방" 화면에 프로젝트 봇 체크박스 목록 |

Flutter 변경은 새 APK(build 30)를 내야 폰에 반영된다. 웹은 배포만으로 반영된다.

### 6-3. VM 러너 `tools/vm-agent/` (새 파일은 50~80줄)

```
tools/vm-agent/
  src/luno/        client.mjs  claim-loop.mjs  reply.mjs
  src/router/      route.mjs  intent.mjs(자연어 제어)  context.mjs(단체방 요약)
  src/queue/       cli-queue.mjs(CLI별 1개)  project-lock.mjs(flock)
  src/executors/   zero-cost-guard.mjs  spawn.mjs  claude.mjs  gemini.mjs  codex.mjs  muse.mjs
  src/hermes-adapter/  server.mjs(127.0.0.1:8787)  completions.mjs
  src/git/         worktree.mjs  branch.mjs  push-pr.mjs  sync.mjs
  src/registry/    scan.mjs  sync.mjs
  src/health/      metrics.mjs  auth-probe.mjs  watchdog.mjs
  systemd/         luno-vm-agent.service  luno-hermes-adapter.service  luno-auth-watchdog.{service,timer}
  test/            실제 git 임시 저장소 + 실제 CLI 호출 테스트(가짜 응답 없음, 단위 테스트의 프로세스 대역은 테스트 폴더에만)
scripts/
  vm-bootstrap.sh  setup-clis.sh  verify-cli-auth.sh  sync-projects.sh
```
- `tools/pc-agent`의 `git.mjs`·`guards.mjs`·`queue.mjs`·`luno.mjs`는 Linux 경로에 맞춰 옮겨 쓴다(검증된 안전장치 유지).
- 기존 `agent.mjs`(763줄) 같은 큰 파일은 이번 범위에서 고치지 않는다. 새 러너는 처음부터 작은 모듈로 쓴다.

### 6-4. 상시 구동과 만료 감시

- systemd: `luno-vm-agent`, `luno-hermes-adapter`, `luno-auth-watchdog.timer`(1시간). 재부팅 후 자동 시작, 죽으면 10초 뒤 재시작.
- 워치독이 CLI 인증 실패를 보면: 서버에 상태 보고 → 배지 🔴 → 알림방에 `[재인증 필요] <CLI명> 세션 만료`와 1분 재인증 명령을 보낸다.
- 지금 집 PC 러너와 같은 봇을 VM도 가져가면 작업이 엇갈린다. VM 검증(T1~T9)이 끝나면 PC 러너를 끈다(결정 D7).

---

## 7. 단계별 진행과 검증

| Phase | 내용 | 끝났다는 기준 | PO 손이 필요한 것 |
|---|---|---|---|
| 2 | VM 생성, `vm-bootstrap.sh`, 4개 CLI 설치·로그인·`verify-cli-auth.sh` | 4개 모두 `OAUTH_OK`, 유료 키 0건 스캔 결과 | CLI 로그인 브라우저 승인 4번(각 1분), `claude setup-token` 1번 |
| 3 | 서버 S1~S6, 앱 C1~C5, `tools/vm-agent` | 로컬 테스트 전체 통과 + 실서버 배포 | 배포 승인, 호스트 토큰 발급(관리자 작업), APK build 30 설치 |
| 4 | 프로젝트 이관, 레지스트리 동기화, 봇 생성 | 고른 프로젝트 전부 VM 경로·봇·1:1방 존재 | 1-3의 1·3번 처리, 이관할 프로젝트 확정 |
| 5 | **집 PC 러너를 끈 상태**에서 T1~T9 실행 | 항목별 PASS/FAIL·소요 시간·커밋 해시를 지시서 5장 양식으로 보고 | 폰으로 T1~T9 실제 입력(또는 Claude가 웹에서 실행하고 PO가 폰 화면 확인) |

T1~T9 정의는 지시서 4장 Phase 5를 그대로 쓴다. 핸들은 규칙에 맞게 `@luno_dev`, `@proja`, `@projb` 대신 실제 이관 프로젝트 2개로 바꾼다(예: `@marketing`, `@alltravel`).

---

## 8. PO 결정 필요 사항

| # | 결정 | 권장 |
|---|---|---|
| D1 | **크레딧 만료(2027-01-06) 뒤 VM을 유지할지.** 유지하면 월 약 19~21만원 실결제, 예산 차단 장치 기준도 바꿔야 함 | 우선 크레딧 기간 동안 운영하고, 1월 첫 주에 계속 쓸지 결정. 만료 전날 VM을 멈추는 예약을 함께 걸어 둠 |
| D2 | `cloudflared` 터널 설치 여부 | **설치 안 함.** 지금 구조(VM이 서버에서 작업을 가져감)로 모든 시나리오가 된다. 열린 입구가 없어 더 안전 |
| D3 | 처음 붙일 프로젝트 | 35개 전부 대신 **활발한 5~8개로 시작**(예: luno_dev, marketing, alltravel, otahub, openmarket, aimusic). 나머지는 레지스트리에 한 줄 추가로 언제든 |
| D4 | 실제로 구독 중인 CLI | 이 PC에 Claude Code·Codex(`~/.codex`)·Muse 흔적 확인. **Gemini는 미확인** — 구독/무료 계정 여부 알려 주세요 |
| D5 | `@luno` 핸들 | `@luno_dev` 사용(서버 예약어 유지가 사칭 방지에 안전) |
| D6 | 병합 방식 | VM은 브랜치 푸시 + PR 생성까지. 병합은 GitHub에서 PO가(나중에 LUNO 버튼 추가 가능) |
| D7 | 집 PC 러너 | VM 검증 끝나면 끔(삭제 아님, 다시 켤 수 있게 둠) |
| D8 | 디스크 | 100GB로 시작(필요 시 늘림) |

**PO가 바로 할 일 1개:** 1-3의 1번 GitHub 토큰 폐기(결정과 무관하게 지금 필요).

승인 방법: "설계서 승인" 또는 결정 번호별로 답(예: "D1 크레딧 기간만, D3 6개, D4 Gemini 무료 있음, 나머지 권장대로").
