"""Work done by the queue worker."""

import logging
import uuid

from rq import get_current_job
from sqlalchemy import select

from app.bank import PLAID, BankError
from app.db import system_session
from app.links import forget_old_links, send_link
from app.models import BankConnection
from app.queue import enqueue_sync
from app.sync import set_status, sync_connection

logger = logging.getLogger(__name__)

# The bank can take a few minutes to prepare a new connection's history. Check back at
# these intervals, then leave the rest to the scheduled sync.
HISTORY_CHECK_DELAYS = [3, 5, 10, 20, 40, 60, 120, 300]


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


def send_link_job(link_id: str) -> None:
    # A failure is raised again, so that the queue retries it.
    send_link(uuid.UUID(link_id))


def forget_old_links_job() -> None:
    forget_old_links()


def sync_all_job() -> None:
    """Queue a sync for every connection that can still be reached."""
    with system_session() as db:
        ids = db.scalars(
            select(BankConnection.id).where(
                BankConnection.status != "needs_reconnect", BankConnection.provider == PLAID
            )
        ).all()
    for connection_id in ids:
        # No quick rechecks here: the next scheduled run covers unfinished history.
        enqueue_sync(connection_id, attempt=len(HISTORY_CHECK_DELAYS))
