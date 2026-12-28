import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { AddAccount, EditAccount, useReload } from "./AccountForm";
import { type Account, api, type Connections } from "./api";
import { ConnectBank } from "./ConnectBank";
import { BankActions, bankStatus } from "./ConnectionPanel";
import { money, shortDate } from "./format";
import { ImportForm } from "./ImportForm";
import { MatchReview } from "./MatchReview";
import { allAccounts } from "./scope";
import { say } from "./Toasts";

type Open = { id: string; form: "edit" | "import" } | null;

export function AccountsPage({ provider, connections, own_accounts }: Connections) {
  // One form at a time, so it is always clear which account it is about.
  const [open, setOpen] = useState<Open>(null);
  const accounts = allAccounts({ provider, connections, own_accounts });
  const business = accounts.filter(({ purpose }) => purpose === "business").length;
  const shared = { open, setOpen };

  return (
    <main>
      <title>Accounts | ClearWorth</title>
      <div className="band">
        <div className="band-inner">
          <h1>Accounts</h1>
          {accounts.length > 0 && (
            <dl className="figures">
              <div>
                <dt>Personal</dt>
                <dd>{accounts.length - business}</dd>
              </div>
              <div>
                <dt>Business</dt>
                <dd>{business}</dd>
              </div>
            </dl>
          )}
        </div>
      </div>
      <div className="page forecast">
        <div className="stack">
          <MatchReview />
          {accounts.length === 0 && (
            <section className="card" aria-labelledby="no-accounts">
              <h2 id="no-accounts">Where is your money?</h2>
              <p>
                Add each place it comes in or goes out: a bank, PayPal, Cash App. Then give each one
                its file of transactions, and ClearWorth adds them up without counting moves between
                them.
              </p>
            </section>
          )}
          {own_accounts.map((account) => (
            <section key={account.id} className="card" aria-label={account.name}>
              <AccountRow account={account} place={account.institution!} {...shared} heading />
            </section>
          ))}
          {connections.map((bank) => (
            <section key={bank.id} className="card" aria-label={bank.institution_name}>
              <h2>{bank.institution_name}</h2>
              <p className="hint" role="status">
                {bankStatus(bank)}
              </p>
              <ul className="rows">
                {bank.accounts.map((account) => (
                  <li key={account.id} className="account-row">
                    <AccountRow account={account} {...shared} />
                  </li>
                ))}
              </ul>
              <BankActions connection={bank} />
            </section>
          ))}
        </div>
        <div className="stack">
          <section className="card card-tinted" aria-labelledby="add-account">
            <h2 id="add-account">Add an account</h2>
            <p className="hint">
              For any bank or app that lets you download your transactions. No password needed.
            </p>
            <AddAccount onAdded={(id) => setOpen({ id, form: "import" })} />
          </section>
          {(provider === "plaid" || connections.length === 0) && (
            <section className="card" aria-labelledby="connect-bank">
              <h2 id="connect-bank">Or connect a bank</h2>
              <p className="hint">
                {provider === "demo"
                  ? "This copy has a demo bank with made-up transactions."
                  : "New transactions then arrive by themselves."}
              </p>
              <ConnectBank provider={provider} secondary={connections.length > 0} />
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

type RowProps = {
  account: Account;
  place?: string;
  heading?: boolean;
  open: Open;
  setOpen: (open: Open) => void;
};

function AccountRow({ account, place, heading = false, open, setOpen }: RowProps) {
  const reload = useReload();
  const own = account.institution !== null;
  const { id, name, mask, purpose, transactions } = account;
  const remove = useMutation({
    mutationFn: () => api.removeAccount(id),
    onSuccess: async () => {
      await reload();
      say(`Removed ${name} and its transactions.`);
    },
  });
  const form = open?.id === id ? open.form : null;
  const close = () => setOpen(null);
  const Name = heading ? "h2" : "h3";
  const count = `${transactions.toLocaleString("en-US")} transaction${transactions === 1 ? "" : "s"}`;

  function onRemove() {
    const message = `Remove ${name}? Its ${count} will be deleted from ClearWorth.`;
    if (window.confirm(message)) remove.mutate();
  }

  return (
    <>
      <div className="card-head">
        <Name>
          {name} <span className="tag">{purpose === "business" ? "Business" : "Personal"}</span>
        </Name>
        <p className="amount">
          {account.current_balance === null
            ? ""
            : `${money(Number(account.current_balance), account.currency)}${account.type === "credit" ? " owed" : ""}`}
        </p>
      </div>
      <p className="hint">
        {[place !== name && place, mask && `ending ${mask}`].filter(Boolean).join(", ")}
        {(place && place !== name) || mask ? ". " : ""}
        {transactions === 0
          ? "No transactions yet."
          : `${count}, ${shortDate(account.first_date!)} to ${shortDate(account.last_date!)}.`}
        {own && account.balance_date && ` Balance from ${shortDate(account.balance_date)}.`}
        {own && account.current_balance === null && " Balance not filled in."}
      </p>
      {form === null && (
        <div className="measure-actions">
          {own && (
            <button
              className="link-button"
              onClick={() => setOpen({ id, form: "import" })}
              aria-label={`Add a file to ${name}`}
            >
              Add a file
            </button>
          )}
          <button
            className="link-button"
            onClick={() => setOpen({ id, form: "edit" })}
            aria-label={`Change ${name}`}
          >
            Change
          </button>
          {transactions > 0 && (
            <Link
              to={`/transactions?accounts=${id}`}
              aria-label={`See the transactions of ${name}`}
            >
              Transactions
            </Link>
          )}
          {own && (
            <button
              className="link-button"
              disabled={remove.isPending}
              onClick={onRemove}
              aria-label={`Remove ${name}`}
            >
              Remove
            </button>
          )}
        </div>
      )}
      {form === "edit" && <EditAccount account={account} onDone={close} />}
      {form === "import" && <ImportForm account={account} onDone={close} />}
      {remove.error && (
        <p className="error" role="alert">
          {remove.error.message}
        </p>
      )}
    </>
  );
}
