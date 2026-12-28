import type { ReactNode } from "react";

import { PUBLIC_PAGES } from "./site";

const UPDATED = "December 28, 2026";

function Legal({ title, heading, children }: { title: string; heading: string; children: ReactNode }) {
  return (
    <main className="legal">
      <title>{title}</title>
      <h1>{heading}</h1>
      <p className="hint">Last updated {UPDATED}</p>
      {children}
    </main>
  );
}

export function PrivacyPage() {
  const contact = import.meta.env.VITE_CONTACT_EMAIL;
  return (
    <Legal title={PUBLIC_PAGES.privacy.title} heading="Privacy policy">
      <p>
        ClearWorth is a personal project that shows you where your money goes. It has no ads, sells
        nothing about you, and only keeps what it needs to work.
      </p>

      <h2>What is stored</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your email address, and a hash of your password. The
          password itself can't be read back from it.
        </li>
        <li>
          <strong>Your bank data:</strong> account names, types, last digits and balances, and your
          transactions. The key that lets ClearWorth ask your bank for updates is encrypted.
        </li>
        <li>
          <strong>Files you add:</strong> the transactions in a file you download from a bank or
          payment app, with their dates, names, notes and amounts. The file itself is read once and
          not kept.
        </li>
        <li>
          <strong>What you add:</strong> accounts and their names, whether they are personal or
          business, your answers about transfers and duplicates, budgets, goals, what-if plans and the categories you
          correct.
        </li>
        <li>
          <strong>Technical records:</strong> the web server logs each request with its time, IP
          address and page, but not what you searched for. To stop password guessing and spam, a
          scrambled form of your IP address or email is kept for up to an hour.
        </li>
      </ul>

      <h2>Connecting a bank</h2>
      <p>
        Bank sign-in is handled by Plaid, in Plaid's own window, so ClearWorth never sees your bank
        password. Plaid is told a random ID for your account, not your email. What Plaid does with
        your data is covered by{" "}
        <a href="https://plaid.com/legal/#end-user-privacy-policy">Plaid's privacy policy</a>. This
        version only connects to Plaid's test banks or a built-in demo bank, not to real ones.
      </p>

      <h2>Cookies</h2>
      <p>
        There is one cookie. It keeps you logged in, lasts up to 14 days, and goes when you log out.
        The site can't work without it and it isn't used to track you, which is why there is no
        cookie banner.
      </p>

      <h2>Visit counts</h2>
      <p>
        ClearWorth counts how often each page is opened per day. The count is only a number. It
        isn't linked to you, your device or your account, and no analytics company is involved.
      </p>

      <h2>How long it is kept</h2>
      <ul>
        <li>Demo accounts are deleted with everything in them after about a day.</li>
        <li>
          Disconnecting a bank deletes its accounts and transactions. A goal that followed one of
          them keeps the last balance.
        </li>
        <li>Removing an account you added deletes its transactions in the same way.</li>
        <li>Budgets, goals and plans stay until you delete them.</li>
        <li>
          You can delete your whole account on the Account page, which is linked at the bottom of
          every page once you log in. That ends access to your banks and deletes everything above
          right away, except lines already in the web server's log and backups of the database.
          Backups are deleted after 7 days.
        </li>
      </ul>

      {contact && (
        <>
          <h2>Contact</h2>
          <p>
            Questions about your data, or something you want deleted? Write to{" "}
            <a href={`mailto:${contact}`}>{contact}</a>.
          </p>
        </>
      )}

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes with it.</p>
    </Legal>
  );
}

export function TermsPage() {
  return (
    <Legal title={PUBLIC_PAGES.terms.title} heading="Terms and conditions">
      <p>By using ClearWorth you agree to these terms. If you don't, please don't use it.</p>

      <h2>What ClearWorth is</h2>
      <p>
        A free personal project for looking at your own spending, bills and goals. It can't move
        money, and it isn't a bank or a payment service.
      </p>

      <h2>It isn't financial advice</h2>
      <p>
        Forecasts, tips and what-if plans are estimates worked out from past transactions and the
        numbers you type in. They can be wrong. Check with your bank or an adviser before you decide
        anything that matters.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>Use an email address that is yours, and keep your password to yourself.</li>
        <li>Only connect accounts, or add files from accounts, that you are allowed to look at.</li>
        <li>Demo accounts are for looking around. They are deleted after about a day.</li>
      </ul>

      <h2>Fair use</h2>
      <p>
        Don't try to break in, see other people's data, overload the site, or sign up with scripts.
        Accounts that do can be closed.
      </p>

      <h2>No guarantees</h2>
      <p>
        ClearWorth is provided as it is. It may have mistakes, go offline, or be shut down, so don't
        rely on it as the only record of your money. As far as the law allows, there is no liability
        for losses that come from using it. Nothing here takes away rights that the law gives you.
      </p>

      <h2>Changes</h2>
      <p>These terms can change, and the date at the top shows when they last did.</p>
    </Legal>
  );
}
