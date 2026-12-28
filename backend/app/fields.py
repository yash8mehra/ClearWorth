"""Input types shared by the routes."""

import unicodedata
from typing import Annotated

from pydantic import AfterValidator, StringConstraints


def without_control_characters(text: str) -> str:
    # Postgres can't store a null character, and none of the others belong in a name.
    if any(unicodedata.category(character) == "Cc" for character in text):
        raise ValueError("Remove the special characters and try again")
    return text


PlainText = Annotated[str, AfterValidator(without_control_characters)]
# What people call their goals and plans.
ShortName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=60),
    AfterValidator(without_control_characters),
]
