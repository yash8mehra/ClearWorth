"""Check the public setup, docker-compose.online.yml: https, no sign-up, and fair limits.

Run it against a throwaway copy that was started with DEMOS_PER_HOUR=2. Two containers play two
visitors with an address of their own: python scripts/online_test.py <project> <site address>
"""

import subprocess
import sys
from typing import Self

PROJECT, SITE = sys.argv[1], sys.argv[2]
DEMO = ("-X", "POST", f"{SITE}/api/auth/demo")


def docker(*command: str) -> str:
    return subprocess.run(["docker", *command], check=True, capture_output=True, text=True).stdout


class Visitor:
    def __enter__(self) -> Self:
        network = f"{PROJECT}_outside"
        options = ("--rm", "--detach", "--network", network, "--entrypoint", "sleep")
        self.container = docker("run", *options, "curlimages/curl:8.17.0", "300").strip()
        return self

    def __exit__(self, *_) -> None:
        docker("rm", "--force", self.container)

    def open(self, *request: str) -> tuple[int, str]:
        """The status and headers. The test certificate isn't signed by anyone known."""
        to_proxy = ("--connect-to", "::proxy:")
        answer = docker(
            "exec", self.container, "curl", "-sk", "-D-", "-o/dev/null", *to_proxy, *request
        )
        return int(answer.split()[1]), answer.lower()


with Visitor() as ana, Visitor() as ben:
    status, headers = ana.open(SITE.replace("https:", "http:") + "/privacy")
    assert status == 308 and f"location: {SITE}/privacy" in headers, "http doesn't lead to https"

    status, headers = ana.open(f"{SITE}/privacy")
    assert status == 200, f"The website answered {status} over https"
    assert "strict-transport-security: max-age=" in headers, "Browsers aren't told to keep https"

    account = '{"email": "ana@example.com", "password": "correct horse battery"}'
    as_json = ("-H", "Content-Type: application/json", "-d", account)
    status, _ = ana.open(*as_json, f"{SITE}/api/auth/signup")
    assert status == 403, f"Sign-up isn't closed: {status}"

    status, headers = ana.open(*DEMO)
    assert status == 201, f"The demo answered {status}"
    assert "; secure" in headers, "The login cookie would also be sent over http"

    # Every request claims to come from somewhere else.
    codes = []
    for number in range(1, 4):
        address = f"203.0.113.{number}"
        names = ("X-Forwarded-For", "X-Real-IP", "Forwarded", "CF-Connecting-IP")
        claims = [part for name in names for part in ("-H", f"{name}: {address}")]
        codes.append(ana.open(*claims, *DEMO)[0])
    assert codes == [201, 429, 429], f"A made-up address gets around the limit: {codes}"

    status, _ = ben.open(*DEMO)
    assert status == 201, f"One visitor used up another's limit: {status}"

print("https works, sign-up is closed, and made-up addresses don't get around the limits.")
