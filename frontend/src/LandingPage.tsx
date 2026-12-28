import { Depths } from "./Depths";
import { useSmoothScroll } from "./motion";
import { PlayLake } from "./PlayLake";
import { PublicPage } from "./PublicPage";
import { HOME, SLOGAN } from "./site";
import { useDemo } from "./useDemo";

export function LandingPage() {
  useSmoothScroll();
  const demo = useDemo();

  return (
    <PublicPage loggedIn={false}>
      <main className="landing">
        <title>{HOME.title}</title>
        <div className="landing-hero">
          <div className="landing-pitch">
            <h1>See how deep your money runs</h1>
            <p className="slogan">{SLOGAN}</p>
            <p>
              ClearWorth shows what you can spend before payday, and where your balance is heading.
              Move the sliders to see your next six months.
            </p>
            <div className="demo-offer">
              <button className="button" disabled={demo.isPending} onClick={() => demo.mutate()}>
                Try a demo account
              </button>
              <p className="hint">Made-up money, no sign-up.</p>
            </div>
            {demo.error && (
              <p className="error" role="alert">
                {demo.error.message}
              </p>
            )}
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
        </div>
      </main>
    </PublicPage>
  );
}
