# ClearWorth

A personal finance website. Sign up, connect a bank through [Plaid](https://plaid.com/), and see the transactions from all your accounts in one place.

- **Overview:** your balance on every day as the level of a lake, with ranges, one account at a time, and the next 30 days predicted. Below it are the money left until payday, the bills on their way, and things worth a look, such as a price rise. A summary says what was spent, what came in, what was saved and how your goals are going, for this month, last month or 12 months.
- **Spending:** this month against your usual one, spending by category, budgets, and the bills and subscriptions it found.
- **Forecast:** spending in the next 3 months with a likely range, and how close the same prediction was in past months.
- **What if:** a planner for changes you are thinking about, such as buying a car with a loan, a job that pays less, or a new cost. It shows your balance, an ordinary month and your goals next to where you are heading now. Changes can be combined, saved and compared.
- **Goals:** what you are saving for, how far along each goal is, and what to put aside a month to get there in time.
- **Accounts:** connect a bank, or add any bank, PayPal or Cash App account with a CSV file you download from it. Name each one, mark it personal or business, and answer questions about possible transfers and duplicates.
- **Transactions:** search, filter, fix a category for one charge or a whole merchant, and download a CSV.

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

   Set `WEB_PORT` in `.env` if port 8080 is taken.

3. Open <http://localhost:8080> and create an account. Then add an account with a CSV file from your bank, or connect a bank as described next. Without Plaid's keys, files are the only way to add transactions.

### Connect real banks

1. Create an account at [dashboard.plaid.com](https://dashboard.plaid.com/signup), and get production access. The free [Trial plan](https://dashboard.plaid.com/trial-plan) is for new teams in the US and Canada.
2. In the dashboard's [Link settings](https://dashboard.plaid.com/link/data-transparency-v5), pick what you use the data for and publish it. Plaid requires this before its window opens for real banks.
3. Copy the client ID and the **Production** secret from the [keys page](https://dashboard.plaid.com/developers/keys) into `PLAID_CLIENT_ID` and `PLAID_PRODUCTION_SECRET` in `.env`. Add the second line if it isn't there.
4. Run `docker compose up --build` again and choose "Connect a bank".

The Trial plan allows 10 bank connections in total. Disconnecting one doesn't give it back, and connecting the same bank again uses another. When a bank's sign-in expires, choose "Sign in again" next to it instead. That repairs the connection you have, keeps its transactions, and doesn't use another.

ClearWorth only talks to Plaid's production service. A bank connected in Plaid's sandbox by an earlier version stays as it was, but no longer updates.

### Send email

Without an email service, signing up logs you in right away and no address is verified. That is fine on your own computer. A public copy should send email. Signing up then ends with a link in an email, a forgotten password can be replaced from one, and neither page tells a stranger who has an account.

Any service that offers SMTP works. Put its details in `.env` and run `docker compose up --build` again:

```
SMTP_HOST=smtp.example.com
SMTP_USERNAME=...
SMTP_PASSWORD=...
MAIL_FROM=ClearWorth <hello@clearworth.example>
```

The connection uses port 587 with STARTTLS. For a service that wants TLS from the start, add `SMTP_PORT=465` and `SMTP_SECURITY=tls`. Links in emails start with `SITE_URL`.

Accounts from before email was turned on keep working. Their Account page offers to verify the address.

### Forgot your password

If your copy sends email, use the link on the log in page. If it doesn't, make a link yourself and open it within an hour:

```
docker compose exec api python -m app.reset_link you@example.com
```

### Look inside the database

While ClearWorth is running, start the database viewer:

```
docker compose up -d viewer
```

Open <http://localhost:8081/?pgsql=db&username=viewer&db=clearworth&ns=public>. The password is the `POSTGRES_PASSWORD` value in `.env`. Click "select" next to a table on the left to see its rows.

Keep the username as `viewer`. That login can read everyone's rows but can't change any. The viewer only answers on your own computer, and a plain `docker compose up` never starts it. Set `VIEWER_PORT` in `.env` if port 8081 is taken. Turn it off with `docker compose stop viewer`.

## How it works

```mermaid
flowchart LR
  browser["Browser<br>React"] --> web["nginx<br>website and /api proxy"]
  web --> api["FastAPI"]
  api --> db[("Postgres<br>row-level security")]
  api -- "queues a sync" --> redis[("Redis")]
  scheduler["Scheduler<br>every 6 hours"] --> redis
  redis --> worker["RQ worker"]
  worker --> bank["Plaid"]
  worker --> db
```

| Part | Built with |
| --- | --- |
| Website | React, TypeScript, Vite, served by nginx. GSAP and Lenis move the landing page |
| API | Python, FastAPI, SQLAlchemy |
| Database | Postgres, with Alembic migrations |
| Background work | RQ on Redis: one worker and one scheduler |

**Syncing.** Connecting a bank puts a job on the Redis queue, and a worker copies the transactions into Postgres. The scheduler queues another sync every six hours. Each sync saves its place with Plaid's cursor, so it only asks for what changed. Running the same sync twice changes nothing, temporary failures are retried, and if two syncs overlap the later one drops its result.

**Numbers.** Totals are worked out from the saved transactions on every request, so they always match them. A refund lowers spending in its category instead of counting as income. Cash and check deposits count as income. Transfers, cash withdrawals and credit card payments are left out, because counting them would count the same money twice, and the Spending page says how much was left out. Different currencies are never added together.

**Summary.** Saved means income minus spending, the same figure the Spending page calls "Left over". It is below zero when more went out than came in. What moved into savings accounts is shown apart from it, because moving your own money is neither income nor spending.

**Several accounts.** Overview, Spending, Forecast and Transactions can be about all accounts, the personal or business ones, or just one, and each page names the accounts it counts. A month's total is added up from its accounts, and every total links to the transactions behind it. Budgets, goals and plans always look at all accounts.

**Files.** `statements.py` reads the CSV files of Bank of America (accounts and cards), PayPal and Cash App, and plain ones with a date, a description and an amount. Each provider has its own columns, signs and dates, so each has its own reader. Plain files can be in any currency, from a Currency column or the sign next to an amount. When the dates in a file fit both month first and day first, or a bank writes its signs the other way around, you say so once and the account remembers it. A payment through PayPal in another currency counts as what PayPal converted it to. A preview does the whole import and takes it back, so it says exactly what would happen. A transaction gets the same key every time it is in a file, so files can overlap, and a later file corrects an earlier one: a payment that was pending and got cancelled goes away. PayPal and Cash App fees become lines of their own. The file isn't kept.

**Transfers and duplicates.** `matching.py` looks for the same amount in two accounts within 5 days. That alone is a coincidence. It becomes a match when a provider calls the line a transfer, or when a line names the other account, and it is used without asking only when there is enough of that and no other account fits as well. Otherwise both lines count until you answer. Neither side of a transfer counts. Of a purchase made through PayPal and paid by the bank, PayPal's line counts, because it names the shop. Paying a loan stays spending, also when the loan is connected. When two accounts have mostly the same transactions, such as a file and a connection of the same bank, the site says so. Your answers are kept when new files or syncs come in, also when a pending transaction goes through, and any match can be undone from the transaction.

**Saving goals.** A goal either follows the balance of one bank account, or you type in what you have saved. Only one goal can follow an account, so the same dollar never counts twice. The monthly amount is what is still missing divided by the months left, counting a month that has started as a whole one. When a bank is disconnected, a goal that followed one of its accounts keeps the last balance.

**What-ifs.** The current path is today's balance plus an average month, from as many as 6 full months, repeated. A scenario adds its changes to that, month by month. Every number behind it can be seen and replaced, and with fewer than 3 full months of history the page asks for them instead of guessing. Yearly raises, price rises and interest on savings start at zero. The page also runs the same method on your past and says how far off it was.

For a loan, any one of the price, down payment, APR, term and monthly payment can be left empty and is worked out from the others. Numbers that contradict each other, or a payment that would never pay the loan off, are pointed out and left out of the results. Payments are whole cents, and the last one settles what rounding left. The balance is money only, so it leaves out what the car would be worth.

The math runs in the browser, in `loan.ts` and `whatif.ts`, so that results follow every key press. Scenarios are kept in tables of their own, and nothing on the page writes to accounts, transactions, budgets or goals.

**Recurring bills.** Charges from one company count as recurring when they arrive weekly, every two weeks, monthly or every three months. Only the latest unbroken run of charges matters, so a paused subscription comes back. A monthly bill needs three charges, or more when the price swings or the company also has charges that don't fit. One that stops arriving drops off the list.

**Past balances.** Banks only report today's balance. Each earlier day is worked out by undoing the transactions after it. When an account's transactions can't add up to its balance, the graph leaves it out and names it rather than drawing a wrong line.

**Predictions.** A month's spending is predicted as the known bills on the dates they are due, plus the average of everything else over the last 6 full months. The same method is then run on up to 12 past months, using only what was known at the time. The range shown is as wide as 8 in 10 of those predictions missed by, and the Forecast page lists every one. It needs 7 full months of history, and says how many are missing until then. With fewer than 5 past months to test on, the range is the largest miss instead.

**Until payday.** Checking, minus the bills due from it before the next payday. A credit card that is regularly paid from checking counts too, as if what is owed on it now is paid in full on the usual date, because the bank doesn't say how much will be paid. Without a regular payment nothing is guessed, and the page says what is owed instead.

Across 12 simulated accounts with 12 months each, next month's spending was off by 8.6% on average (6.6 to 10.5% for one account). A plain 6-month average does about as well (8.4%), and repeating last month does worse (11.1%). What the bills add is the date each one is due. The ranges held 77% of the months, against the 80% they aim for. Made-up data is more regular than real spending, so expect a wider miss on a real account.

**Fixing a category.** A correction is kept apart from the bank's own category, so a later sync never undoes it. When a pending charge posts, the bank replaces it with a new one, and the correction moves along if the bank says which charge it replaced. Choosing a category for the whole merchant also applies it to new charges, but leaves single corrections alone.

**Keeping users apart.** Every query filters by user, and Postgres row-level security enforces it again. User requests run as a restricted database role that can only see rows belonging to that user, so a query with a missing filter returns nothing rather than someone else's data.

**Secrets.** Bank access tokens are encrypted before they are stored, and the encryption key can be rotated. Passwords are hashed with Argon2. Login sessions use a cookie that scripts can't read, and only a hash of it is stored. ClearWorth never sees a bank password, because Plaid handles the bank sign-in.

**Other protections.** Requests that change something are refused when they come from another website. Logging in, signing up, emails and calls to the bank are limited. A content security policy only lets the site's own scripts and Plaid's run. Search terms, names and amounts stay out of the logs, and browsers are told not to keep copies of the answers. The website's container can reach the API, but not the database or the queue. CI fails when a library has a known vulnerability.

**Landing page.** The lake at the top is worked out from four sliders by `lake.ts`, and GSAP glides the drawing from the old numbers to the new ones. Below it, each picture is a function of how far you have scrolled, from 0 to 1. The two motion libraries are only downloaded on this page, and people who ask their device for less motion get the finished pictures. The numbers in those pictures are samples.

**Emails.** Signing up and asking for a new password answer the same, and do the same work, whether or not the address has an account. The worker looks that up later, and only the email says it. So an account isn't created until the link in the email is opened. A link works once, for 24 hours, or for one hour when it changes a password. Only its hash is stored, and its secret comes after the `#`, so it is in no server's log. Changing or replacing a password ends every other login. Without an email service, sign-up does say when an address is taken, because it can't tell the owner any other way.

**Deleting an account.** The Account page asks for the password, ends ClearWorth's access at every bank, and then deletes the user. Every other table hangs off the user, so the database removes the rest in the same step. If a bank can't be reached, nothing is deleted, so no bank stays connected without an account to end it from.

**Public pages.** The build writes a separate HTML file for each page that anyone can open, with its own title, description and link preview, because search engines and chat apps don't wait for scripts. The list is in `frontend/src/site.ts`, and `sitemap.xml` and `robots.txt` come from it too. Any other address is a real 404.

**Visit counts.** Opening a page adds one to that page's number for the day in Redis. Nothing about the visitor is kept, so there is no analytics company and no cookie banner. See the last 30 days with:

```
docker compose exec api python -m app.visits
```

## Put it online

A public copy needs a proxy or host in front of it that handles https and sends `X-Forwarded-Proto`. Visitors who arrive over http are then sent to https. Set these in `.env`:

- `SITE_URL`: the public address, such as `https://clearworth.example`. It goes into link previews and the sitemap when the website is built.
- `COOKIE_SECURE=true`: only send the login cookie over https.
- The `SMTP_` lines and `MAIL_FROM`, from [Send email](#send-email).

## Test it

GitHub Actions runs all of this on every push.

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

The browser tests use the full app the way a person would, with Playwright. Run them against a second copy, because every test signs up for its own account and the usual limits would stop them. `copy.env` gives that copy higher limits and its own port, and the second compose file puts a sample bank with made-up transactions in Plaid's place. That bank lives with the backend tests and isn't part of the app:

```
docker compose -p clearworth-e2e -f docker-compose.yml -f frontend/e2e/docker-compose.yml --env-file .env --env-file frontend/e2e/copy.env up --build --detach --wait
cd frontend
npx playwright install chromium
npm run e2e
```

Signing up works differently once a copy sends email, so those tests get a run of their own. Run the first command again with `--env-file frontend/e2e/mail.env` after the other env files, which sends email to a stand-in that delivers nothing. Then set the environment variable `WITH_EMAIL` to `true` and run `npm run e2e` again.

`docker compose -p clearworth-e2e down --volumes` removes that copy again. Your own copy and its data are not touched.
