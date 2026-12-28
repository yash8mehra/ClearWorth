import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent, ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { api } from "./api";
import { AuthLayout, NewPassword } from "./AuthLayout";
import { EMAIL_PATHS } from "./site";
import { say } from "./Toasts";

/** The token is after the "#", which browsers never send to a server on their own. */
function useToken(): string {
  const { hash } = useLocation();
  return hash.slice(1);
}

function Problem({ error }: { error: Error | null }) {
  return (
    error && (
      <p className="error" role="alert">
        {error.message}
      </p>
    )
  );
}

/** For an address without a token, such as one that was cut off in an email. */
function BrokenLink({ title, children }: { title: string; children: ReactNode }) {
  return (
    <AuthLayout title={title}>
      <div className="auth-form">
        <h1>This link isn't complete</h1>
        <p>Open it from the email again, or copy all of it. {children}</p>
      </div>
    </AuthLayout>
  );
}

export function ForgotPage() {
  const title = "Forgot your password? | ClearWorth";
  const ask = useMutation({ mutationFn: api.forgotPassword });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask.mutate(String(new FormData(event.currentTarget).get("email")));
  }

  if (ask.isSuccess) {
    return (
      <AuthLayout title={title}>
        <div className="auth-form" role="status">
          <h1>Check your email</h1>
          <p>
            If <strong>{ask.variables}</strong> has an account, we sent it a link to choose a new
            password. The link works for an hour.
          </p>
          <p className="auth-other">
            <Link to="/login">Log in</Link>
          </p>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={title}>
      <form className="auth-form" onSubmit={onSubmit}>
        <h1>Forgot your password?</h1>
        <p>We'll email you a link to choose a new one.</p>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <Problem error={ask.error} />
        <button className="button" disabled={ask.isPending}>
          Email me a link
        </button>
        <p className="auth-other">
          Remembered it? <Link to="/login">Log in</Link>
        </p>
      </form>
    </AuthLayout>
  );
}

export function ResetPage() {
  const title = "Choose a new password | ClearWorth";
  const token = useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const reset = useMutation({
    mutationFn: (password: string) => api.resetPassword(token, password),
    onSuccess: () => {
      // The server ended every login, so this browser's is gone too.
      queryClient.setQueryData(["me"], null);
      queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "me" });
      say("Your password was changed. Log in with the new one.");
      navigate("/login", { replace: true });
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    reset.mutate(String(new FormData(event.currentTarget).get("password")));
  }

  if (!token) {
    return (
      <BrokenLink title={title}>
        You can also <Link to={EMAIL_PATHS.forgot}>ask for a new one</Link>.
      </BrokenLink>
    );
  }
  return (
    <AuthLayout title={title}>
      <form className="auth-form" onSubmit={onSubmit}>
        <h1>Choose a new password</h1>
        <NewPassword label="New password" />
        <Problem error={reset.error} />
        <button className="button" disabled={reset.isPending}>
          Save password
        </button>
        {reset.error && (
          <p className="auth-other">
            <Link to={EMAIL_PATHS.forgot}>Ask for a new link</Link>
          </p>
        )}
      </form>
    </AuthLayout>
  );
}

export function ConfirmPage() {
  const title = "Confirm your email | ClearWorth";
  const token = useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // On a button and not on opening, because some mail programs open every link to check it.
  const confirm = useMutation({
    mutationFn: () => api.confirmEmail(token),
    onSuccess: async () => {
      // The link is used up by now, so a failure here isn't one of confirming.
      const user = await queryClient
        .fetchQuery({ queryKey: ["me"], queryFn: api.me })
        .catch(() => null);
      say(user ? "Your email is confirmed." : "Your email is confirmed. Now log in.");
      navigate(user ? "/account" : "/login", { replace: true });
    },
  });

  if (!token) return <BrokenLink title={title}>{null}</BrokenLink>;
  return (
    <AuthLayout title={title}>
      <div className="auth-form">
        <h1>Confirm your email</h1>
        <p>This shows that the address is yours. Then you can log in with your password.</p>
        <Problem error={confirm.error} />
        <button className="button" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
          Confirm
        </button>
        <p className="auth-other">
          Didn't sign up or ask for this? Close this page and nothing happens.
        </p>
      </div>
    </AuthLayout>
  );
}
