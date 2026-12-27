"""Walk through step 1 on a running copy that uses the demo bank: sign up, connect, sync."""

import json
import secrets
import sys
import time
import urllib.request
from http.cookiejar import CookieJar

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
browser = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))


def call(method: str, path: str, body: dict | None = None):
    request = urllib.request.Request(
        BASE + path,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    with browser.open(request, timeout=10) as response:
        return json.loads(response.read() or "null")


with browser.open(BASE, timeout=10) as page:
    assert b"ClearWorth" in page.read(), "The website did not load"

email = f"smoke-{secrets.token_hex(4)}@example.com"
call("POST", "/api/auth/signup", {"email": email, "password": secrets.token_urlsafe()})
assert call("GET", "/api/connections")["provider"] == "demo", "Run this with no Plaid keys set"
token = call("POST", "/api/connections/link-token")["link_token"]
call("POST", "/api/connections", {"public_token": token, "institution_name": "Demo Bank"})

deadline = time.monotonic() + 30
while (status := call("GET", "/api/connections")["connections"][0]["status"]) == "syncing":
    assert time.monotonic() < deadline, "The worker did not finish the sync within 30 seconds"
    time.sleep(0.5)
assert status == "ok", f"The sync ended as {status}"

found = len(call("GET", "/api/transactions")["transactions"])
assert found, "No transactions arrived"
print(f"Signed up, connected the demo bank and got {found} transactions on the first page.")
