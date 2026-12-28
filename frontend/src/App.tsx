import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { type ComponentType, lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigationType } from "react-router";

import { api, type User } from "./api";
import { AuthPage } from "./AuthPage";
import { PrivacyPage, TermsPage } from "./LegalPages";
import { NotFound } from "./NotFound";
import { PublicPage } from "./PublicPage";
import { APP_PATHS, HOME, PUBLIC_PAGES } from "./site";
import { signupsOpen } from "./signups";
import { Toasts } from "./Toasts";

// Downloaded after logging in, so that the public pages open faster.
const HomePage = lazy(() => import("./HomePage").then((file) => ({ default: file.HomePage })));

const landing = () => import("./LandingPage").then((file) => ({ default: file.LandingPage }));
const LazyLandingPage = lazy(landing);
let Landing: ComponentType = LazyLandingPage;
// Most people who open the home page are new, so this doesn't wait to hear whether they are.
// Once it is here it can be drawn at once, without a loading message first.
if (window.location.pathname === HOME.path) {
  landing().then(
    (page) => (Landing = page.default),
    () => {},
  );
}

const COUNTED = [HOME.path, ...Object.values(PUBLIC_PAGES).map((page) => page.path), ...APP_PATHS];

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity });
  const { pathname } = useLocation();
  useEffect(() => {
    // A missed count is nothing to bother a visitor with.
    if (COUNTED.includes(pathname)) api.countVisit(pathname).catch(() => {});
  }, [pathname]);

  const loggedIn = !!me.data;
  const goingBack = useNavigationType() === "POP";
  useEffect(() => {
    // The browser finds the old place itself when someone goes back.
    if (!goingBack) window.scrollTo(0, 0);
  }, [pathname, goingBack]);

  return (
    <>
    <Routes>
      {/* These two never wait for the account, so they also open while it can't be reached. */}
      <Route path="/privacy" element={<PublicPage loggedIn={loggedIn}><PrivacyPage /></PublicPage>} />
      <Route path="/terms" element={<PublicPage loggedIn={loggedIn}><TermsPage /></PublicPage>} />
      <Route path="*" element={<Account me={me} />} />
    </Routes>
    <Toasts />
    </>
  );
}

function Account({ me }: { me: UseQueryResult<User | null> }) {
  if (me.isPending) return <p className="page-message">Loading…</p>;
  if (me.error) {
    return (
      <div className="page-message" role="alert">
        <p>{me.error.message}</p>
        <button className="button" onClick={() => me.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (!me.data) {
    // Without sign-up nobody has an account to log in to, so the demo button is the way in.
    const open = signupsOpen();
    const toDemo = <Navigate to={HOME.path} replace />;
    return (
      <Routes>
        <Route path="/signup" element={open ? <AuthPage key="signup" mode="signup" /> : toDemo} />
        <Route path="/login" element={open ? <AuthPage key="login" mode="login" /> : toDemo} />
        <Route
          path="/"
          element={
            <Suspense fallback={<p className="page-message">Loading…</p>}>
              <Landing />
            </Suspense>
          }
        />
        {APP_PATHS.map((path) => (
          <Route key={path} path={path} element={<Navigate to="/login" replace />} />
        ))}
        <Route path="*" element={<PublicPage loggedIn={false}><NotFound /></PublicPage>} />
      </Routes>
    );
  }
  return (
    <Suspense fallback={<p className="page-message">Loading…</p>}>
      <HomePage user={me.data} />
    </Suspense>
  );
}
