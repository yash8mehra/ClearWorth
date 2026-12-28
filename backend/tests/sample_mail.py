"""A stand-in for an email service. It keeps what it is sent, and delivers nothing.

It isn't part of the app, like sample_bank.py. The backend tests start it in conftest.py. For the
browser tests, frontend/e2e/docker-compose.yml runs this file, and the messages to one address are
at http://localhost:8091/?to=ana@example.com
"""

import json
import threading
from email import message_from_bytes, policy
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import StreamRequestHandler, ThreadingTCPServer
from urllib.parse import parse_qs, urlsplit


class SampleMail(ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, address: tuple[str, int]):
        super().__init__(address, _Conversation)
        self.messages: list[EmailMessage] = []

    def to(self, email: str) -> list[EmailMessage]:
        return [message for message in self.messages if message["To"] == email]


class _Conversation(StreamRequestHandler):
    def _say(self, line: str) -> None:
        self.wfile.write(f"{line}\r\n".encode())

    def handle(self) -> None:
        self._say("220 sample mail")
        while line := self.rfile.readline():
            verb = line[:4].upper()
            if verb == b"DATA":
                self._say("354 go ahead")
                lines = []
                while (part := self.rfile.readline()) not in (b".\r\n", b""):
                    # A line that starts with a dot is sent with one more.
                    lines.append(part.removeprefix(b"."))
                message = message_from_bytes(b"".join(lines), policy=policy.default)
                self.server.messages.append(message)
            elif verb == b"QUIT":
                self._say("221 bye")
                return
            self._say("250 ok")


def serve_inbox(mail: SampleMail, port: int) -> None:
    class Inbox(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            to = parse_qs(urlsplit(self.path).query).get("to", [""])[0]
            found = [{"subject": m["Subject"], "text": m.get_content()} for m in mail.to(to)]
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(found).encode())

        def log_message(self, *_: object) -> None:
            pass

    ThreadingHTTPServer(("0.0.0.0", port), Inbox).serve_forever()


if __name__ == "__main__":
    server = SampleMail(("0.0.0.0", 2525))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    serve_inbox(server, 8091)
