import { Link } from "react-router";

/** The name, with the buoy that marks today on the balance graph. It leads home from anywhere. */
export function Logo() {
  return (
    <Link to="/" className="wordmark">
      <svg width="24" height="28" viewBox="-12 -32 24 36" aria-hidden="true">
        <path d="M-5 -8 -2.5 -25h5L5 -8Z" fill="#ffc83a" />
        <circle cy="-28.5" r="3" fill="#fff3cf" />
        <path d="M-12 -8h24l-3.5 9.5a3 3 0 0 1-2.8 2h-11.4a3 3 0 0 1-2.8-2Z" fill="#ffc83a" />
      </svg>
      ClearWorth
    </Link>
  );
}
