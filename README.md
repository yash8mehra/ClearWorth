# ClearWorth

A personal finance website. Sign up, connect a bank through [Plaid](https://plaid.com/docs/sandbox/), and see the transactions from all your accounts in one place. The dashboard shows spending by category, income against spending for each month, budgets, and the bills and subscriptions it found.

Forecasts and a public demo are planned next.

## Run it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Python 3.

1. Create `.env`, which holds your secrets and is ignored by git:

   ```
   python scripts/setup_env.py
   ```

2. Start everything:

   ```
   docker compose up --build
   ```

3. Open <http://localhost:8080>, create an account and connect the demo bank.

### Use Plaid's test banks

1. Create a free account at [dashboard.plaid.com](https://dashboard.plaid.com/signup).
2. Copy the client ID and the **Sandbox** secret from the [keys page](https://dashboard.plaid.com/developers/keys) into `PLAID_CLIENT_ID` and `PLAID_SECRET` in `.env`.
3. Run `docker compose up --build` again and choose "Connect a bank".
4. Search for "First Platypus Bank", then sign in with the username `user_transactions_dynamic` and any password.

ClearWorth only talks to Plaid's sandbox, so it can't reach a real bank account.

## How it works

| Part | Built with |
| --- | --- |
| Website | React, TypeScript, Vite, served by nginx |
| API | Python, FastAPI, SQLAlchemy |
| Database | Postgres, with Alembic migrations |
| Background work | RQ on Redis: one worker and one scheduler |

**Syncing.** Connecting a bank puts a job on the Redis queue, and a worker copies the transactions into Postgres. The scheduler queues another sync every six hours. Each sync saves its place with Plaid's cursor, so it only asks for what changed. Running the same sync twice changes nothing, temporary failures are retried, and if two syncs overlap the later one drops its result.

**Dashboard numbers.** Totals are worked out from the saved transactions on every request, so they always match them. A refund lowers spending in its category instead of counting as income. Transfers, cash withdrawals and credit card payments are left out, because counting them would count the same money twice, and the dashboard says how much was left out. Different currencies are never added together.

**Recurring bills.** Charges from one company count as recurring when they arrive weekly, every two weeks, monthly or every three months, and the price stays close to the one before. A monthly bill needs three charges. One that stops arriving drops off the list.

**Keeping users apart.** Every query filters by user, and Postgres row-level security enforces it again. User requests run as a restricted database role that can only see rows belonging to that user, so a query with a missing filter returns nothing rather than someone else's data.

**Secrets.** Bank access tokens are encrypted before they are stored, and the encryption key can be rotated. Passwords are hashed with Argon2. Login sessions use a cookie that scripts can't read, and only a hash of it is stored. ClearWorth never sees a bank password, because Plaid handles the bank sign-in.

## Test it

GitHub Actions runs all of this on every push, then starts the full app in Docker and connects the demo bank.

```
cd backend
uv sync
uv run pytest
```

The backend tests need a Postgres database called `clearworth_test` and a Redis server. Their addresses can be changed with `TEST_DATABASE_URL` and `TEST_REDIS_URL`.

```
cd frontend
npm ci
npm test
```
