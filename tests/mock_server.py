# IITA Internal Use
# Mock Fuelrod endpoints for testing scripts/call.sh. Usage: mock_server.py PORT
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

KEY = "test-key-123"
state = {"known": 41, "calls": 0, "flaky": 0}
lock = threading.Lock()


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self):
        m = re.fullmatch(r"/app-releases/([^/]+)(/update)?", self.path)
        if self.path == "/__stats":
            return self.send(200, state)
        if not m:
            return self.send(404, b"<html>nope</html>", "text/html")
        app, upd = m.group(1), m.group(2)
        if app == "html":
            return self.send(200, b"<html>login</html>", "text/html")
        if app == "boom":
            return self.send(500, {"message": "Server exploded"})
        if app == "flaky":  # 503 twice then OK (GET) / used to prove POST is not retried
            with lock:
                state["flaky"] += 1
                n = state["flaky"]
            if n <= 2:
                return self.send(503, {"message": "busy"})
        if app == "throttle":
            with lock:
                state["flaky"] += 1
                n = state["flaky"]
            if n <= 1:
                return self.send(429, {"message": "Too Many Attempts."})
        if app == "badbuild":
            return self.send(200, {"app": app, "build_number": "abc", "min_build": None})
        if app.lower() != "android" and app not in ("flaky", "throttle"):
            return self.send(404, {"message": "Unknown app."})
        if upd:
            if self.headers.get("X-Api-Key") != KEY:
                code = 401 if not self.headers.get("X-Api-Key") else 403
                return self.send(code, {"message": "Invalid API key."})
            with lock:
                state["known"] += 1
                state["calls"] += 1
        return self.send(200, {"app": "android", "build_number": state["known"],
                               "min_build": 40 if app.lower() == "android" else None,
                               "updated_at": "2026-11-28T10:00:00+00:00"})

    do_GET = do_POST = handle_any


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
