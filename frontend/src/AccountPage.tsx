import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";

import { api, type User } from "./api";
import { NewPassword } from "./AuthLayout";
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
          <p className="row-title">{user.email}</p>
          {user.email_verified !== null && <VerifyEmail verified={user.email_verified} />}
        </section>
        <ChangePassword />
        <section className="card" aria-labelledby="delete-heading">
          <h2 id="delete-heading">Delete your account</h2>
          <p>
            This ends access to your banks and deletes your transactions, budgets, goals, plans and
            login right away. It can't be undone. To keep a copy of your transactions, download the
            CSV on the Transactions page first.
          </p>
          <form className="goal-form" onSubmit={onSubmit}>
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

function VerifyEmail({ verified }: { verified: boolean }) {
  const send = useMutation({ mutationFn: api.verifyEmail });
  if (verified) return <p className="hint">This email is verified.</p>;
  if (send.isSuccess) {
    return (
      <p className="hint" role="status">
        We sent you a link. Open it within 24 hours.
      </p>
    );
  }
  return (
    <>
      <p className="hint">
        This email isn't verified yet. Verify it to be sure that you can get a new password there.
      </p>
      <button className="link-button" disabled={send.isPending} onClick={() => send.mutate()}>
        Email me a link
      </button>
      {send.error && (
        <p className="error" role="alert">
          {send.error.message}
        </p>
      )}
    </>
  );
}

function ChangePassword() {
  const change = useMutation({
    mutationFn: ({ current, next }: { current: string; next: string }) =>
      api.changePassword(current, next),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    change.mutate(
      { current: String(fields.get("current")), next: String(fields.get("password")) },
      {
        onSuccess: () => {
          form.reset();
          say("Your password was changed.");
        },
      },
    );
  }

  return (
    <section className="card" aria-labelledby="password-heading">
      <h2 id="password-heading">Change your password</h2>
      <p>This logs you out everywhere else.</p>
      <form className="goal-form" onSubmit={onSubmit}>
        <label>
          Current password
          <input
            name="current"
            type="password"
            autoComplete="current-password"
            maxLength={128}
            required
          />
        </label>
        <NewPassword label="New password" />
        <div className="form-actions">
          <button className="button" disabled={change.isPending}>
            Change password
          </button>
        </div>
        {change.error && (
          <p className="error" role="alert">
            {change.error.message}
          </p>
        )}
      </form>
    </section>
  );
}
