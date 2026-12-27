"""Create .env from .env.example, with new random secrets. Never replaces an existing .env."""

import base64
import secrets
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
target = root / ".env"

if target.exists():
    sys.exit(".env already exists, so nothing was changed.")

text = (root / ".env.example").read_text(encoding="utf-8")
text = text.replace("POSTGRES_PASSWORD=\n", f"POSTGRES_PASSWORD={secrets.token_hex(24)}\n")
key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
text = text.replace("TOKEN_ENCRYPTION_KEYS=\n", f"TOKEN_ENCRYPTION_KEYS={key}\n")
target.write_text(text, encoding="utf-8", newline="\n")
print("Created .env. Add your Plaid sandbox keys to it, or leave them empty for the demo bank.")
