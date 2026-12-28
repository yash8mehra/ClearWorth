import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// jsdom has no layout, so nothing can scroll or glide. Pages show their finished pictures.
window.scrollTo = () => {};
window.matchMedia = (media) => Object.assign(new EventTarget(), { matches: true, media }) as MediaQueryList;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
