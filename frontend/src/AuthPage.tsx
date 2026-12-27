import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link } from "react-router";

import { api } from "./api";
import { LedgerPreview } from "./LedgerPreview";

const TEXT = {
  signup: {
    heading: "Create your account",
    action: "Create account",
    passwordHint: "At least 10 characters",
    other: "Already have an account?",
    otherLink: "Log in",
    otherPath: "/login",
  },
  login: {
    heading: "Log in",
    action: "Log in",
    passwordHint: null,
    other: "New here?",
    otherLink: "Create an account",
    otherPath: "/signup",
  },
};

export function AuthPage({ mode }: { mode: "signup" | "login" }) {
  const text = TEXT[mode];
  const queryClient = useQueryClient();
  const submit = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      mode === "signup" ? api.signUp(email, password) : api.logIn(email, password),
    onSuccess: (user) => queryClient.setQueryData(["me"], user),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
  }

  return (
    <main className="auth">
      <section className="auth-intro">
        <p className="wordmark">ClearWorth</p>
        <p className="auth-pitch">See what comes in and what goes out, across every account</p>
        <LedgerPreview />
      </section>
      <form className="auth-form" onSubmit={onSubmit}>
        <h1>{text.heading}</h1>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            minLength={mode === "signup" ? 10 : undefined}
            maxLength={128}
            aria-describedby={text.passwordHint ? "password-hint" : undefined}
            required
          />
        </label>
        {text.passwordHint && (
          <p className="hint" id="password-hint">
            {text.passwordHint}
          </p>
        )}
        {submit.error && (
          <p className="error" role="alert">
            {submit.error.message}
          </p>
        )}
        <button className="button" disabled={submit.isPending}>
          {text.action}
        </button>
        <p className="hint">
          {text.other} <Link to={text.otherPath}>{text.otherLink}</Link>
        </p>
      </form>
    </main>
  );
}
