"""Which accounts a page is about: all of them, the personal or business ones, or just one."""

import uuid
from typing import Annotated, Literal

from fastapi import Depends
from sqlalchemy import Select, select

from app.models import Account


class ScopeQuery:
    def __init__(
        self,
        account_id: uuid.UUID | None = None,
        purpose: Literal["personal", "business"] | None = None,
    ) -> None:
        self.account_id = account_id
        self.purpose = purpose

    @property
    def everything(self) -> bool:
        return self.account_id is None and self.purpose is None

    def accounts(self, user_id: uuid.UUID) -> Select[tuple[uuid.UUID]]:
        query = select(Account.id).where(Account.user_id == user_id)
        if self.account_id:
            query = query.where(Account.id == self.account_id)
        if self.purpose:
            query = query.where(Account.purpose == self.purpose)
        return query


Scope = Annotated[ScopeQuery, Depends()]
