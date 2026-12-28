"""Database sessions.

Tables that hold financial data have Postgres row-level security. `user_session` drops to
a restricted role and tells Postgres whose request this is, so a query that forgets its
user filter returns nothing instead of another person's data. `system_session` is not
restricted: use it only to work out who the user is, or to find work for the job queue.
"""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.config import get_settings


@lru_cache
def get_engine() -> Engine:
    # A failed query would otherwise put names and amounts in the log.
    return create_engine(get_settings().database_url, pool_pre_ping=True, hide_parameters=True)


@contextmanager
def system_session() -> Iterator[Session]:
    with Session(get_engine(), expire_on_commit=False) as session, session.begin():
        yield session


@contextmanager
def user_session(user_id: uuid.UUID) -> Iterator[Session]:
    with system_session() as session:
        # Both settings are local to this transaction, so nothing leaks through the pool.
        session.execute(text("SET LOCAL ROLE clearworth_app"))
        session.execute(
            text("SELECT set_config('app.user_id', :user_id, true)"), {"user_id": str(user_id)}
        )
        yield session
