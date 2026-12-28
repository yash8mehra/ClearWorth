import datetime as dt
import uuid
from functools import lru_cache

from redis import Redis
from rq import Queue, Retry

from app.config import get_settings

QUEUE_NAME = "sync"


@lru_cache
def get_redis() -> Redis:
    return Redis.from_url(get_settings().redis_url)


def get_queue() -> Queue:
    return Queue(QUEUE_NAME, connection=get_redis())


def enqueue_email(link_id: uuid.UUID) -> None:
    """Queue an email, ahead of any syncs. Only the link's id goes to Redis, never the address."""
    get_queue().enqueue(
        "app.jobs.send_link_job",
        str(link_id),
        at_front=True,
        retry=Retry(max=3, interval=[10, 60, 300]),
        job_timeout=60,
    )


def enqueue_sync(connection_id: uuid.UUID, *, attempt: int = 0, delay_seconds: int = 0) -> None:
    """Queue a sync. Only the connection's id goes to Redis, never its bank token."""
    job = ("app.jobs.sync_connection_job", str(connection_id), attempt)
    options = {"retry": Retry(max=3, interval=[10, 60, 300]), "job_timeout": 300}
    if delay_seconds:
        get_queue().enqueue_in(dt.timedelta(seconds=delay_seconds), *job, **options)
    else:
        get_queue().enqueue(*job, **options)
