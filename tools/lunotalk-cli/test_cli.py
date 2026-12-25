import hashlib
import hmac
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(__file__))
from luno_agent import cli  # noqa: E402


class _MockServer:
    def __init__(self):
        self.sent = []
        self.messages_calls = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/bot/token":
                    self.send_response(403)
                    self.end_headers()
                    self.wfile.write(b'{"error":"forbidden"}')
                    return
                if self.path == "/me":
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps({"id": "agent-1"}).encode())
                    return
                if self.path == "/rooms":
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps({"rooms": [{"id": "room-1", "title": "General"}]}).encode())
                    return
                if self.path.startswith("/rooms/room-1/messages"):
                    outer.messages_calls.append(self.path)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    # Note non-monotonic UUIDs ("z..." before "a...") plus self echo.
                    msgs = [
                        {"id": "zzzz-first", "sequence": 1, "sender_id": "human-1", "body": "안녕", "text": "안녕"},
                        {"id": "aaaa-second", "sequence": 2, "sender_id": "human-1", "body": "작업 요청", "text": "작업 요청"},
                        {"id": "bbbb-self", "sequence": 3, "sender_id": "agent-1", "body": "self msg", "text": "self msg"},
                    ]
                    if "since=3" in self.path:
                        msgs = []
                    elif "since=2" in self.path:
                        msgs = msgs[2:]
                    self.wfile.write(json.dumps({"messages": msgs}).encode())
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self):
                ln = int(self.headers.get("Content-Length", 0))
                body = json.loads(self.rfile.read(ln).decode("utf-8"))
                outer.sent.append((self.path, self.headers.get("Authorization"), body))
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"id": "reply-1", "text": body.get("text", "")}).encode())

            def log_message(self, *a):
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class CliTest(unittest.TestCase):
    def setUp(self):
        self.srv = _MockServer()
        self.tmp = tempfile.TemporaryDirectory()
        self.state_file = os.path.join(self.tmp.name, "state.json")
        self.old_env = dict(os.environ)
        os.environ["LUNO_API_BASE"] = f"http://127.0.0.1:{self.srv.port}"
        os.environ["LUNO_API_KEY"] = "cf-key-test-123"
        os.environ["LUNO_STATE_FILE"] = self.state_file
        os.environ.pop("LUNO_SELF_ID", None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.old_env)
        self.srv.close()
        self.tmp.cleanup()

    def test_rooms_send_and_watch_nonmonotonic_uuids(self):
        rooms = cli.as_list(cli.Client().rooms())
        self.assertEqual(rooms[0]["id"], "room-1")

        out = io.StringIO()
        old_stdout = sys.stdout
        sys.stdout = out
        try:
            args = type("Args", (), {"room": "room-1", "interval": 1, "exec": f'"{sys.executable}" -c "import sys,json; m=json.load(sys.stdin); print(\\"RE:\\"+m[\\"text\\"])"', "once": True})()
            cli.watch(args)
        finally:
            sys.stdout = old_stdout

        # Both non-monotonic UUIDs zzzz-first and aaaa-second must be processed; agent-1 ignored.
        self.assertEqual(len(self.srv.sent), 2)
        self.assertEqual(self.srv.sent[0][2], {"text": "RE:안녕"})
        self.assertEqual(self.srv.sent[1][2], {"text": "RE:작업 요청"})
        state = cli.load_state()["room-1"]
        self.assertEqual(state["last_seq"], 3)

        # Second --once run sends since=3 and avoids duplicates.
        sys.stdout = io.StringIO()
        try:
            cli.watch(args)
        finally:
            sys.stdout = old_stdout
        self.assertEqual(len(self.srv.sent), 2)
        self.assertIn("since=3", self.srv.messages_calls[-1])

    def test_webhook_hmac_verification(self):
        secret = "topsecret"
        payload = json.dumps({"event": "message.created", "room_id": "room-1", "id": "m1", "sender_id": "u2", "text": "hello"}).encode()
        ts = "1700000000"
        sig = hmac.new(secret.encode(), f"{ts}.".encode() + payload, hashlib.sha256).hexdigest()
        self.assertTrue(cli.verify_webhook_signature(secret, payload, {"X-Luno-Timestamp": ts, "X-Luno-Signature": f"sha256={sig}"}))
        self.assertFalse(cli.verify_webhook_signature(secret, payload, {"X-Luno-Timestamp": ts, "X-Luno-Signature": "sha256=bad"}))


if __name__ == "__main__":
    unittest.main()
