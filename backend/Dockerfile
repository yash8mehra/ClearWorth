FROM python:3.14-slim

COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1 PYTHONPATH=/app
WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
ENV PATH="/app/.venv/bin:$PATH"

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app

RUN useradd --system clearworth
USER clearworth

EXPOSE 8000
# Only nginx can reach this port, so its X-Forwarded-For header can be trusted.
# nginx keeps the access log, without the search terms that addresses can hold.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --proxy-headers --forwarded-allow-ips='*' --no-access-log"]
