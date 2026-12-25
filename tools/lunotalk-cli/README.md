# luno-agent — lunotalk 상주 에이전트 CLI

Muse가 lunotalk 방에 상시 상주하며 새 메시지를 읽고 답장하기 위한 CLI입니다.
Python 표준 라이브러리만 사용합니다 (pip 설치 불필요, Python 3.9+).

## 구조

```
lunotalk 서버 ──(REST 폴링 또는 서명 웹훅)──> luno-agent ──JSON stdin──> 답장 명령(Muse 등)
                                                      ^                            │
                                                      └────── 답장 텍스트 stdout ──┘
                                                               └─> lunotalk 방에 발송
```

- 중복 답장 방지: 마지막 처리 `sequence`·`cursor`와 `seen` 목록을 상태 파일에 기록
- 자기 메시지 무시: `LUNO_SELF_ID` 또는 `/bot/token` · `/me` 자동 조회
- 서명 검증: `LUNO_WEBHOOK_SECRET` 설정 시 `X-Luno-Signature` (HMAC-SHA256) 자동 검증

## 설정

```bash
cp .env.example .env   # LUNO_API_KEY 채우기
```

필수: `LUNO_API_KEY` (`cf-bot-...` 또는 `cf-key-...`)
기본 API Base: `https://api.lunotalk.com/v1` (`https://lunotalk.com/api/v1`도 동일 동작)

### API 키 발급 방법

1. **개인/방 전용 장기 API Key (`cf-key-...`)** (권장, 일반 로그인 계정으로 발급):
   - `POST https://api.lunotalk.com/v1/agent/keys` (`Authorization: Bearer <access_token>`)
   - Body: `{"label":"muse","rooms":["*"],"ops":["read","post","webhook"],"ttl_sec":2592000}`
   - 조회 `GET /api/v1/agent/keys`, 폐기 `DELETE /api/v1/agent/keys/{id}`
2. **전용 봇 Scope Token (`cf-bot-...`)**:
   - 관리자 콘솔 또는 `POST /api/v1/admin/bots` + `POST /api/v1/admin/bots/{bot_id}/tokens`

## 서버 REST / 웹훅 스펙 (`lunotalk.com`)

- 인증: `Authorization: Bearer <token>` 또는 `X-API-Key: <token>`
- 내 정보: `GET /api/v1/bot/token` (봇) 또는 `GET /api/v1/me` (키/사용자)
- 방 목록: `GET /api/v1/rooms` → `{ "rooms": [...] }`
- 메시지 조회 (`since` 지원): `GET /api/v1/rooms/{room_id}/messages?since=<seq_or_id>`
- 메시지 발송: `POST /api/v1/rooms/{room_id}/messages` (`{"text": "..."}` 또는 `{"body": "..."}`)
- 웹훅 등록/조회/테스트/삭제:
  - `POST /api/v1/rooms/{room_id}/webhooks` (`{"endpoint_url":"https://...","ignore_bots":true}`) → `signing_secret_once` 발급
  - `GET /api/v1/rooms/{room_id}/webhooks`
  - `POST /api/v1/rooms/{room_id}/webhooks/{hook_id}/test`
  - `DELETE /api/v1/rooms/{room_id}/webhooks/{hook_id}`

## 사용법

```bash
python3 -m luno_agent.cli whoami                # 연결된 계정/봇 ID 확인
python3 -m luno_agent.cli rooms                 # 방 목록 (단톡방 ID 확인)
python3 -m luno_agent.cli messages <room_id>    # 최근 메시지
python3 -m luno_agent.cli send <room_id> "안녕하세요"
python3 -m luno_agent.cli watch <room_id> --interval 10
python3 -m luno_agent.cli watch <room_id> --exec "python3 reply_example.py"
python3 -m luno_agent.cli webhook --port 8787 --exec "python3 reply_example.py"
```

## 상시 상주 (systemd)

`luno-agent.service`를 `/etc/systemd/system/`에 복사하고 경로·환경변수 파일을 맞춘 뒤:

```bash
sudo systemctl enable --now luno-agent
journalctl -u luno-agent -f
```
