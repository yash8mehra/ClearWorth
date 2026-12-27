import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router";

import { api, ApiError } from "./api";
import { AuthPage } from "./AuthPage";
import { HomePage } from "./HomePage";

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity });

  if (me.isPending) return <p className="page-message">Loading…</p>;
  if (me.error && !(me.error instanceof ApiError && me.error.status === 401)) {
    return (
      <div className="page-message" role="alert">
        <p>{me.error.message}</p>
        <button className="button" onClick={() => me.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (me.error || !me.data) {
    return (
      <Routes>
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/" element={<HomePage user={me.data} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
