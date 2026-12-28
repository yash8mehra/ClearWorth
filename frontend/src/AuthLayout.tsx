import type { ReactNode } from "react";

import { Footer } from "./Footer";
import { Logo } from "./Logo";
import { SLOGAN } from "./site";
import { WaterPreview } from "./WaterPreview";

/** The page around logging in, signing up and choosing a new password. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <main className="auth">
        <title>{title}</title>
        <section className="auth-intro">
          <Logo />
          <div>
            <p className="auth-pitch">See how deep your money runs</p>
            <p className="on-dark">
              Every account as one level that rises with each paycheck, falls with each bill, and
              carries on into next month.
            </p>
            <p className="slogan">{SLOGAN}</p>
          </div>
          <WaterPreview />
        </section>
        {children}
      </main>
      <Footer />
    </>
  );
}

/** A field for a password that is being picked, with the same rule everywhere. */
export function NewPassword({ label }: { label: string }) {
  return (
    <>
      <label>
        {label}
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          aria-describedby="password-hint"
          required
        />
      </label>
      <p className="hint" id="password-hint">
        At least 10 characters
      </p>
    </>
  );
}
