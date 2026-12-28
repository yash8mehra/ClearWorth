"""Make a link to choose a new password, for a copy that can't send email.

Run with: python -m app.reset_link ana@example.com
"""

import sys

from app.links import make_reset_link


def report(email: str) -> str:
    email = email.strip().lower()
    link = make_reset_link(email)
    if link is None:
        return f"No account uses {email}."
    return f"Open this within an hour to choose a new password. It works once.\n{link}"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Add the email address of the account, and nothing else.")
    print(report(sys.argv[1]))
