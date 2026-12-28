import { Link } from "react-router";

import { REPOSITORY } from "./site";

export function Footer({ loggedIn = false }: { loggedIn?: boolean }) {
  return (
    <footer className="site-footer">
      <p>© {new Date().getFullYear()} ClearWorth</p>
      <nav aria-label="About this site">
        {loggedIn && <Link to="/account">Account</Link>}
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <a href={REPOSITORY}>Source code</a>
      </nav>
    </footer>
  );
}
