import { Link } from "react-router";

import { Depths } from "./Depths";
import { useSmoothScroll } from "./motion";
import { PlayLake } from "./PlayLake";
import { PublicPage } from "./PublicPage";
import { HOME } from "./site";
import { useDemo } from "./useDemo";

export function LandingPage() {
  useSmoothScroll();
  const demo = useDemo();
  const tryDemo = (
    <>
      <button className="button" disabled={demo.isPending} onClick={() => demo.mutate()}>
        Try a demo account
      </button>
      {demo.error && (
        <p className="error" role="alert">
          {demo.error.message}
        </p>
      )}
    </>
  );

  return (
    <PublicPage loggedIn={false}>
      <main className="landing">
        <title>{HOME.title}</title>
        <div className="landing-hero">
          <div className="landing-pitch">
            <h1>See how deep your money runs</h1>
            <p>
              This lake is your bank balance for the next six months. Set your numbers, then drag
              the buoy to any day.
            </p>
            {tryDemo}
          </div>
          <PlayLake />
        </div>
        <div className="dive">
          <div className="sounding" aria-hidden="true">
            <svg width="22" height="34" viewBox="-11 0 22 34">
              <path d="M-3 0h6l5 24a8 8 0 0 1-16 0Z" fill="#ffc83a" />
            </svg>
          </div>
          <Depths />
          <section className="lake-floor">
            <h2>Look around with made-up money</h2>
            <p>
              The demo opens a private account with two years of transactions. There's no sign-up, and
              it's deleted after about a day.
            </p>
            {tryDemo}
            <p>
              Or <Link to="/signup">create your own account</Link>.
            </p>
          </section>
        </div>
      </main>
    </PublicPage>
  );
}
