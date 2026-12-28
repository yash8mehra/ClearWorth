"""Work done by the queue worker."""

import datetime as dt
import logging
import uuid

from rq import get_current_job
from sqlalchemy import delete, select

from app.bank import BankError
from app.db import system_session
from app.models import DEMO_DOMAIN, BankConnection, User
from app.queue import enqueue_sync
from app.sync import set_status, sync_connection

logger = logging.getLogger(__name__)

# The bank can take a few minutes to prepare a new connection's history. Check back at
# these intervals, then leave the rest to the scheduled sync.
HISTORY_CHECK_DELAYS = [3, 5, 10, 20, 40, 60, 120, 300]

DEMO_KEPT_FOR = dt.timedelta(days=1)


def sync_connection_job(connection_id: str, attempt: int = 0) -> None:
    connection = uuid.UUID(connection_id)
    try:
        complete = sync_connection(connection)
    except BankError as error:
        logger.warning("Sync of %s failed: %s", connection, error.code)
        if error.code == "ITEM_LOGIN_REQUIRED":
            set_status(connection, "needs_reconnect")
        elif error.retryable:
            _mark_failed_if_last_try(connection)
            raise
        else:
            set_status(connection, "error")
    except Exception:
        _mark_failed_if_last_try(connection)
        raise
    else:
        if complete:
            return
        if attempt < len(HISTORY_CHECK_DELAYS):
            enqueue_sync(
                connection, attempt=attempt + 1, delay_seconds=HISTORY_CHECK_DELAYS[attempt]
            )
        else:
            set_status(connection, "ok")


def _mark_failed_if_last_try(connection_id: uuid.UUID) -> None:
    job = get_current_job()
    if job is None or not job.retries_left:
        set_status(connection_id, "error")


def delete_old_demos_job() -> None:
    """Demo accounts are for a quick look, so they go after about a day."""
    with system_session() as db:
        db.execute(
            delete(User).where(
                User.email.endswith(DEMO_DOMAIN),
                User.created_at < dt.datetime.now(dt.UTC) - DEMO_KEPT_FOR,
            )
        )


def sync_all_job() -> None:
    """Queue a sync for every connection that can still be reached."""
    with system_session() as db:
        ids = db.scalars(
            select(BankConnection.id).where(BankConnection.status != "needs_reconnect")
        ).all()
    for connection_id in ids:
        # No quick rechecks here: the next scheduled run covers unfinished history.
        enqueue_sync(connection_id, attempt=len(HISTORY_CHECK_DELAYS))
