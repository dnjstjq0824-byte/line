#!/usr/bin/env python3
"""lunotalk 상주 에이전트 CLI.

Muse(또는 다른 에이전트)가 lunotalk 방에 상시 상주하며 새 메시지를 읽고 답장하기 위한 도구.
Python 표준 라이브러리만 사용합니다 (pip 설치 불필요, Python 3.9+).

환경변수:
  LUNO_API_BASE        기본 https://api.lunotalk.com/v1 (또는 https://lunotalk.com/api/v1)
  LUNO_API_KEY         API 키 (cf-bot-... 또는 cf-key-..., 코드에 하드코딩 금지)
  LUNO_AUTH_HEADER     기본 Authorization
  LUNO_AUTH_PREFIX     기본 "Bearer "
  LUNO_ROOMS_PATH      기본 /rooms
  LUNO_MESSAGES_PATH   기본 /rooms/{room_id}/messages
  LUNO_SEND_PATH       기본 /rooms/{room_id}/messages
  LUNO_SELF_ID         내 계정/봇 ID (자기 메시지 무시용, 미지정 시 자동 조회)
  LUNO_WEBHOOK_SECRET  선택: 웹훅 수신 시 X-Luno-Signature 검증용 시크릿
  LUNO_STATE_FILE      기본 ~/.luno-agent-state.json
"""
import argparse
import hashlib
import hmac
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

DEFAULT_API_BASE = "https://api.lunotalk.com/v1"
SEEN_CAP = 200


def load_dotenv(path=None):
    env_path = path or os.environ.get("LUNO_ENV_FILE") or ".env"
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                if line.startswith("export "):
                    line = line[7:].strip()
                k, v = line.split("=", 1)
                k, v = k.strip(), v.strip()
                if len(v) >= 2 and ((v[0] == v[-1] == '"') or (v[0] == v[-1] == "'")):
                    v = v[1:-1]
                if k and k not in os.environ:
                    os.environ[k] = v
    except OSError:
        pass


def cfg(name, default=""):
    val = os.environ.get(name)
    return val if (val is not None and val != "") else default


class Client:
    def __init__(self):
        self.base = cfg("LUNO_API_BASE", DEFAULT_API_BASE).rstrip("/")
        self.key = cfg("LUNO_API_KEY")
        if not self.base:
            sys.exit("LUNO_API_BASE 환경변수가 필요합니다. 예) https://api.lunotalk.com/v1")

    def call(self, method, path, body=None, exit_on_error=True):
        url = self.base + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if self.key:
            req.add_header(
                cfg("LUNO_AUTH_HEADER", "Authorization"),
                cfg("LUNO_AUTH_PREFIX", "Bearer ") + self.key,
            )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            err_body = e.read().decode(errors="replace")[:500]
            e.close()
            msg = f"API 오류 {e.code}: {err_body}"
            if not exit_on_error:
                raise RuntimeError(msg)
            sys.exit(msg)
        except urllib.error.URLError as e:
            msg = f"연결 실패: {e.reason}"
            if not exit_on_error:
                raise RuntimeError(msg)
            sys.exit(msg)

    def whoami(self):
        try:
            return self.call("GET", "/bot/token", exit_on_error=False)
        except RuntimeError:
            return self.call("GET", "/me")

    def resolve_self_id(self):
        explicit = cfg("LUNO_SELF_ID")
        if explicit:
            return explicit
        if not self.key:
            return ""
        try:
            info = self.call("GET", "/bot/token", exit_on_error=False)
            if info.get("bot_id"):
                return str(info["bot_id"])
        except RuntimeError:
            pass
        try:
            me = self.call("GET", "/me", exit_on_error=False)
            if me.get("id"):
                return str(me["id"])
        except RuntimeError:
            pass
        return ""

    def rooms(self):
        return self.call("GET", cfg("LUNO_ROOMS_PATH", "/rooms"))

    def messages(self, room_id, since=None):
        path = cfg("LUNO_MESSAGES_PATH", "/rooms/{room_id}/messages").format(room_id=room_id)
        if since is not None and since != "":
            path += ("&" if "?" in path else "?") + f"since={urllib.request.quote(str(since), safe='')}"
        return self.call("GET", path)

    def send(self, room_id, text):
        path = cfg("LUNO_SEND_PATH", "/rooms/{room_id}/messages").format(room_id=room_id)
        return self.call("POST", path, {"text": text})


def as_list(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for k in ("messages", "rooms", "conversations", "data", "items", "results"):
            if isinstance(payload.get(k), list):
                return payload[k]
    return []


def msg_id(m):
    return str(m.get("id") or m.get("message_id") or m.get("created_at") or "")


def msg_seq(m):
    try:
        seq = m.get("sequence")
        return int(seq) if seq is not None and seq != "" else 0
    except (TypeError, ValueError):
        return 0


def sender_id(m):
    return str(m.get("sender_id") or (m.get("sender") or {}).get("id") or "")


def state_path():
    return os.path.expanduser(cfg("LUNO_STATE_FILE", "~/.luno-agent-state.json"))


def load_state():
    p = state_path()
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_state(s):
    p = state_path()
    parent = os.path.dirname(p)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp = f"{p}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(s, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)


def room_cursor_state(state, room_id):
    raw = state.get(room_id)
    if isinstance(raw, dict):
        return {
            "cursor": str(raw.get("cursor") or ""),
            "last_seq": int(raw.get("last_seq") or 0),
            "seen": [str(x) for x in (raw.get("seen") or []) if x][-SEEN_CAP:],
        }
    if isinstance(raw, str) and raw:
        return {"cursor": raw, "last_seq": 0, "seen": [raw]}
    return {"cursor": "", "last_seq": 0, "seen": []}


def run_reply_cmd(cmd, message):
    """새 메시지를 JSON으로 넘기고, stdout 텍스트를 답장으로 받는다. 빈 출력이면 답장 없음."""
    p = subprocess.run(
        cmd,
        shell=True,
        input=json.dumps(message, ensure_ascii=False),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=300,
    )
    if p.returncode != 0:
        print(f"[reply-cmd 오류] {p.stderr[:500]}", file=sys.stderr)
        return ""
    return p.stdout.strip()


def verify_webhook_signature(secret, raw_body, headers):
    if not secret:
        return True
    sig_hdr = headers.get("X-Luno-Signature") or ""
    ts_hdr = headers.get("X-Luno-Timestamp") or ""
    if not sig_hdr.startswith("sha256="):
        return False
    expected = hmac.new(
        secret.encode("utf-8"),
        (f"{ts_hdr}." if ts_hdr else "").encode("utf-8") + raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(sig_hdr[7:], expected)


def watch(args):
    c = Client()
    state = load_state()
    self_id = c.resolve_self_id()
    st = room_cursor_state(state, args.room)
    last_seq = st["last_seq"]
    cursor = st["cursor"]
    seen = list(st["seen"])
    seen_set = set(seen)
    since_display = str(last_seq) if last_seq else (cursor or "-")
    print(
        f"상주 시작: room={args.room} interval={args.interval}s since={since_display} self={self_id or '-'}",
        file=sys.stderr,
    )
    while True:
        since_param = str(last_seq) if last_seq > 0 else (cursor or None)
        try:
            msgs = as_list(c.messages(args.room, since=since_param))
        except SystemExit as e:
            print(e, file=sys.stderr)
            if args.once:
                break
            time.sleep(args.interval)
            continue
        for m in msgs:
            mid = msg_id(m)
            seq = msg_seq(m)
            if last_seq and seq and seq <= last_seq:
                continue
            if mid and mid in seen_set:
                if seq > last_seq:
                    last_seq = seq
                continue
            if seq > last_seq:
                last_seq = seq
            if mid:
                cursor = mid
                seen.append(mid)
                seen_set.add(mid)
                if len(seen) > SEEN_CAP:
                    dropped = seen.pop(0)
                    seen_set.discard(dropped)
            st = {"cursor": cursor, "last_seq": last_seq, "seen": seen}
            state[args.room] = st
            if self_id and sender_id(m) == self_id:
                save_state(state)
                continue
            print(json.dumps(m, ensure_ascii=False), flush=True)
            if args.exec:
                reply = run_reply_cmd(args.exec, m)
                if reply:
                    c.send(args.room, reply)
                    print(f"[답장 발송] {reply[:80]}", file=sys.stderr)
            save_state(state)
        if args.once:
            break
        time.sleep(args.interval)


def make_webhook_handler(client, room_default, exec_cmd, self_id="", secret=""):
    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            if secret and not verify_webhook_signature(secret, body, self.headers):
                self.send_response(401)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":"invalid signature"}')
                return
            try:
                event = json.loads(body or b"{}")
            except Exception:
                event = {"raw": body.decode(errors="replace")}
            if event.get("event") == "luno.webhook_test":
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true,"test":true}')
                return
            print(json.dumps(event, ensure_ascii=False), flush=True)
            room = event.get("room_id") or event.get("conversation_id") or room_default
            is_self = bool(self_id and sender_id(event) == self_id)
            if exec_cmd and room and client and not is_self:
                reply = run_reply_cmd(exec_cmd, event)
                if reply:
                    client.send(room, reply)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')

        def log_message(self, *a):
            pass

    return H


def webhook(args):
    """lunotalk 서버 웹훅 이벤트를 받아 같은 흐름으로 처리."""
    c = Client() if cfg("LUNO_API_KEY") else None
    self_id = c.resolve_self_id() if c else cfg("LUNO_SELF_ID")
    secret = cfg("LUNO_WEBHOOK_SECRET")
    handler = make_webhook_handler(c, args.room, args.exec, self_id=self_id, secret=secret)
    print(f"웹훅 수신 대기: http://0.0.0.0:{args.port}/ (sig={'on' if secret else 'off'})", file=sys.stderr)
    HTTPServer(("0.0.0.0", args.port), handler).serve_forever()


def main():
    load_dotenv()
    ap = argparse.ArgumentParser(prog="luno-agent", description="lunotalk 상주 에이전트 CLI")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("whoami", help="현재 API 키 계정/봇 정보 확인")
    sub.add_parser("rooms", help="방 목록 조회")
    p = sub.add_parser("messages", help="방 메시지 조회")
    p.add_argument("room")
    p.add_argument("--since")
    p = sub.add_parser("send", help="메시지 발송")
    p.add_argument("room")
    p.add_argument("text")
    p = sub.add_parser("watch", help="폴링 상주 (새 메시지 감지 + 선택적 자동 답장)")
    p.add_argument("room")
    p.add_argument("--interval", type=int, default=10)
    p.add_argument("--exec", help="새 메시지를 JSON stdin으로 받아 답장 텍스트를 stdout으로 내는 명령")
    p.add_argument("--once", action="store_true", help="한 번만 확인하고 종료")
    p = sub.add_parser("webhook", help="웹훅 수신 서버 상주")
    p.add_argument("--port", type=int, default=8787)
    p.add_argument("--room", default="")
    p.add_argument("--exec", help="이벤트를 JSON stdin으로 받아 답장 텍스트를 stdout으로 내는 명령")
    args = ap.parse_args()
    if args.cmd == "whoami":
        print(json.dumps(Client().whoami(), ensure_ascii=False, indent=2))
    elif args.cmd == "rooms":
        print(json.dumps(Client().rooms(), ensure_ascii=False, indent=2))
    elif args.cmd == "messages":
        print(json.dumps(Client().messages(args.room, args.since), ensure_ascii=False, indent=2))
    elif args.cmd == "send":
        print(json.dumps(Client().send(args.room, args.text), ensure_ascii=False, indent=2))
    elif args.cmd == "watch":
        watch(args)
    elif args.cmd == "webhook":
        webhook(args)


if __name__ == "__main__":
    main()
