import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";

import { api, type User } from "./api";
import { AuthPage } from "./AuthPage";
import { PrivacyPage, TermsPage } from "./LegalPages";
import { NotFound } from "./NotFound";
import { PublicPage } from "./PublicPage";
import { APP_PATHS, HOME, PUBLIC_PAGES } from "./site";

// Downloaded after logging in, so that the public pages open faster.
const HomePage = lazy(() => import("./HomePage").then((file) => ({ default: file.HomePage })));

const COUNTED = [HOME.path, ...Object.values(PUBLIC_PAGES).map((page) => page.path), ...APP_PATHS];

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity });
  const { pathname } = useLocation();
  useEffect(() => {
    // A missed count is nothing to bother a visitor with.
    if (COUNTED.includes(pathname)) api.countVisit(pathname).catch(() => {});
  }, [pathname]);

  const loggedIn = !!me.data;
  return (
    <Routes>
      {/* These two never wait for the account, so they also open while it can't be reached. */}
      <Route path="/privacy" element={<PublicPage loggedIn={loggedIn}><PrivacyPage /></PublicPage>} />
      <Route path="/terms" element={<PublicPage loggedIn={loggedIn}><TermsPage /></PublicPage>} />
      <Route path="*" element={<Account me={me} />} />
    </Routes>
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
    return (
      <Routes>
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        {[HOME.path, ...APP_PATHS].map((path) => (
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
