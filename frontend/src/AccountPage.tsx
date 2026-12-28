import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";

import { api, type User } from "./api";
import { say } from "./Toasts";

export function AccountPage({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: api.deleteAccount,
    onSuccess: () => {
      // Without a user, this page gives way to the log in page.
      queryClient.setQueryData(["me"], null);
      queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "me" });
      say("Your account was deleted.");
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    if (window.confirm("Delete your account and everything in it? This can't be undone.")) {
      remove.mutate(password);
    }
  }

  return (
    <main>
      <title>Account | ClearWorth</title>
      <div className="band">
        <div className="band-inner">
          <h1>Account</h1>
        </div>
      </div>
      <div className="page account-page">
        <section className="card" aria-labelledby="signed-in-heading">
          <h2 id="signed-in-heading">Logged in as</h2>
          <p className="row-title">
            {user.demo ? "A demo account, deleted by itself after about a day" : user.email}
          </p>
        </section>
        <section className="card" aria-labelledby="delete-heading">
          <h2 id="delete-heading">Delete your account</h2>
          <p>
            This ends access to your banks and deletes your transactions, budgets, goals, plans and
            login right away. It can't be undone. To keep a copy of your transactions, download the
            CSV on the Transactions page first.
          </p>
          <form className="goal-form" onSubmit={onSubmit}>
            {!user.demo && (
              <label>
                Your password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  required
                />
              </label>
            )}
            <div className="form-actions">
              <button className="button button-danger" disabled={remove.isPending}>
                Delete account
              </button>
            </div>
            {remove.error && (
              <p className="error" role="alert">
                {remove.error.message}
              </p>
            )}
          </form>
        </section>
      </div>
    </main>
  );
}
