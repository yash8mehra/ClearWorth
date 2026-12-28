import type { ReactNode } from "react";
import { Link } from "react-router";

import { Footer } from "./Footer";
import { Logo } from "./Logo";
import { signupsOpen } from "./signups";

/** A page that anyone can open, with a way into the app at the top. */
export function PublicPage({ loggedIn, children }: { loggedIn: boolean; children: ReactNode }) {
  return (
    <>
      <header className="top-bar">
        <Logo />
        {loggedIn ? (
          <Link className="top-bar-action" to="/">
            Back to your overview
          </Link>
        ) : (
          signupsOpen() && (
            <>
              <Link className="top-bar-action" to="/login">
                Log in
              </Link>
              <Link className="top-bar-signup" to="/signup">
                Sign up
              </Link>
            </>
          )
        )}
      </header>
      {children}
      <Footer loggedIn={loggedIn} />
    </>
  );
}
