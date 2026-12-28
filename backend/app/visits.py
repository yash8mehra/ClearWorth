"""Counts page visits without following anyone: a number per page per day, and nothing else.

See the last 30 days with: python -m app.visits
"""

import datetime as dt

from app.queue import get_redis

KEPT_FOR = dt.timedelta(days=400)


def _key(day: dt.date) -> str:
    return f"visits:{day.isoformat()}"


def count_visit(page: str) -> None:
    key = _key(dt.datetime.now(dt.UTC).date())
    with get_redis().pipeline() as pipe:
        pipe.hincrby(key, page, 1)
        pipe.expire(key, KEPT_FOR)
        pipe.execute()


def visits(days: int = 30) -> dict[dt.date, dict[str, int]]:
    """Visits per page for each day that had any, newest first."""
    today = dt.datetime.now(dt.UTC).date()
    found = {}
    for back in range(days):
        day = today - dt.timedelta(days=back)
        if counts := get_redis().hgetall(_key(day)):
            found[day] = {page.decode(): int(count) for page, count in counts.items()}
    return found


def report() -> str:
    lines = []
    for day, counts in visits().items():
        lines.append(f"{day}  {sum(counts.values())} visits")
        busiest_first = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        lines += [f"{count:>8}  {page}" for page, count in busiest_first]
    return "\n".join(lines) or "No visits in the last 30 days."


if __name__ == "__main__":
    print(report())
