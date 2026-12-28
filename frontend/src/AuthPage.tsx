import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link } from "react-router";

import { api } from "./api";
import { AuthLayout, NewPassword } from "./AuthLayout";
import { EMAIL_PATHS, PUBLIC_PAGES } from "./site";

const TEXT = {
  signup: {
    heading: "Create your account",
    action: "Create account",
    other: "Already have an account?",
    otherLink: "Log in",
    otherPath: "/login",
  },
  login: {
    heading: "Log in",
    action: "Log in",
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
    onSuccess: (user) => {
      if (user) queryClient.setQueryData(["me"], user);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
  }

  if (submit.isSuccess && !submit.data) {
    return (
      <AuthLayout title={PUBLIC_PAGES[mode].title}>
        <div className="auth-form" role="status">
          <h1>Check your email</h1>
          <p>
            We sent a message to <strong>{submit.variables.email}</strong>. Open the link in it
            within 24 hours, then log in with the password you picked.
          </p>
          <p className="hint">
            Nothing there after a few minutes? Look in your spam folder, or{" "}
            <button type="button" className="link-button" onClick={() => submit.reset()}>
              try again
            </button>
            .
          </p>
          <p className="auth-other">
            <Link to="/login">Log in</Link>
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={PUBLIC_PAGES[mode].title}>
      <form className="auth-form" onSubmit={onSubmit}>
        <h1>{text.heading}</h1>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        {mode === "signup" ? (
          <NewPassword label="Password" />
        ) : (
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </label>
        )}
        {mode === "signup" ? (
          <p className="hint">
            By creating an account you agree to the <Link to="/terms">terms</Link> and the{" "}
            <Link to="/privacy">privacy policy</Link>.
          </p>
        ) : (
          <p className="hint">
            <Link to={EMAIL_PATHS.forgot}>Forgot your password?</Link>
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
        <p className="auth-other">
          {text.other} <Link to={text.otherPath}>{text.otherLink}</Link>
        </p>
      </form>
    </AuthLayout>
  );
}
