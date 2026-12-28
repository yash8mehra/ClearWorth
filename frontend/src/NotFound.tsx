import { Link } from "react-router";

import { NOT_FOUND_TITLE } from "./site";

export function NotFound() {
  return (
    <main className="not-found">
      <title>{NOT_FOUND_TITLE}</title>
      <svg width="96" height="112" viewBox="-16 -34 32 38" aria-hidden="true">
        <g transform="rotate(-24)">
          <path d="M-5 -8 -2.5 -25h5L5 -8Z" fill="#ffc83a" />
          <circle cy="-28.5" r="3" fill="#fff3cf" />
          <path d="M-12 -8h24l-3.5 9.5a3 3 0 0 1-2.8 2h-11.4a3 3 0 0 1-2.8-2Z" fill="#ffc83a" />
        </g>
      </svg>
      <h1>This page drifted off</h1>
      <p>There is nothing at this address. The link may be old, or have a typo in it.</p>
      <Link className="button" to="/">
        Back to ClearWorth
      </Link>
    </main>
  );
}
