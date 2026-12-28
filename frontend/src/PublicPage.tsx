import type { ReactNode } from "react";
import { Link } from "react-router";

import { Footer } from "./Footer";
import { Logo } from "./Logo";

/** A page that anyone can open, with a way into the app at the top. */
export function PublicPage({ loggedIn, children }: { loggedIn: boolean; children: ReactNode }) {
  return (
    <>
      <header className="top-bar">
        <Logo />
        <Link className="top-bar-action" to={loggedIn ? "/" : "/login"}>
          {loggedIn ? "Back to your overview" : "Log in"}
        </Link>
      </header>
      {children}
      <Footer loggedIn={loggedIn} />
    </>
  );
}
