import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link } from "react-router";

import { api } from "./api";
import { Footer } from "./Footer";
import { Logo } from "./Logo";
import { PUBLIC_PAGES } from "./site";
import { WaterPreview } from "./WaterPreview";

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

  const demo = useMutation({
    mutationFn: api.tryDemo,
    onSuccess: (user) => queryClient.setQueryData(["me"], user),
  });
  const error = demo.error ?? submit.error;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    demo.reset();
    submit.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
  }

  return (
    <>
      <main className="auth">
        <title>{PUBLIC_PAGES[mode].title}</title>
        <section className="auth-intro">
          <Logo />
          <div>
            <p className="auth-pitch">See how deep your money runs</p>
            <p className="on-dark">
              Every account as one level that rises with each paycheck, falls with each bill, and
              carries on into next month.
            </p>
          </div>
          <WaterPreview />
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
          {mode === "signup" && (
            <p className="hint">
              By creating an account you agree to the <Link to="/terms">terms</Link> and the{" "}
              <Link to="/privacy">privacy policy</Link>.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error.message}
            </p>
          )}
          <button className="button" disabled={submit.isPending}>
            {text.action}
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={demo.isPending}
            onClick={() => demo.mutate()}
          >
            Try a demo account
          </button>
          <p className="hint">Two years of made-up transactions, with no sign-up</p>
          <p className="auth-other">
            {text.other} <Link to={text.otherPath}>{text.otherLink}</Link>
          </p>
        </form>
      </main>
      <Footer />
    </>
  );
}
