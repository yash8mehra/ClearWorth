"""Recurring jobs. Run with: rq cron app.schedule"""

from rq.cron import register

from app.jobs import sync_all_job
from app.queue import QUEUE_NAME

register(sync_all_job, queue_name=QUEUE_NAME, cron="0 */6 * * *")
