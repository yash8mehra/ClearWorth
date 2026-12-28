import { Link } from "react-router";

import { CONTACT_EMAIL, REPOSITORY } from "./site";

export function Footer() {
  return (
    <footer className="site-footer">
      <p>© {new Date().getFullYear()} ClearWorth</p>
      <nav aria-label="About this site">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <a href={REPOSITORY}>Source code</a>
        <Contact text="Contact" />
      </nav>
    </footer>
  );
}

/** An email address once there is a public one, and the project's issues until then. */
export function Contact({ text }: { text?: string }) {
  return CONTACT_EMAIL ? (
    <a href={`mailto:${CONTACT_EMAIL}`}>{text ?? CONTACT_EMAIL}</a>
  ) : (
    <a href={`${REPOSITORY}/issues`}>{text ?? "an issue on GitHub"}</a>
  );
}
