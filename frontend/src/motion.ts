import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { type RefObject, useEffect, useState } from "react";

gsap.registerPlugin(ScrollTrigger);

/** True for people who asked their device for less motion. They get the finished pictures. */
export const wantsStill = () =>
  !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Lets the page glide to a stop, in step with the drawings that follow the scroll. */
export function useSmoothScroll() {
  useEffect(() => {
    if (wantsStill()) return;
    const lenis = new Lenis();
    const step = (seconds: number) => lenis.raf(seconds * 1000);
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(step);
    // Text moves a little when the fonts arrive, and the scroll positions with it.
    void document.fonts.ready.then(() => ScrollTrigger.refresh());
    return () => {
      gsap.ticker.remove(step);
      lenis.destroy();
    };
  }, []);
}

/** From 0 when the element comes into view to 1 when it reaches the middle of the screen. */
export function useScrollProgress(ref: RefObject<HTMLElement | null>): number {
  const [progress, setProgress] = useState(() => (wantsStill() ? 1 : 0));
  useEffect(() => {
    if (wantsStill()) return;
    const state = { progress: 0 };
    const tween = gsap.to(state, {
      progress: 1,
      ease: "none",
      onUpdate: () => setProgress(state.progress),
      // "clamp" ends it at the bottom of the page, if the middle of the screen is out of reach.
      scrollTrigger: { trigger: ref.current, start: "top 80%", end: "clamp(center 50%)", scrub: 0.5 },
    });
    return () => {
      tween.scrollTrigger?.kill();
      tween.kill();
    };
  }, [ref]);
  return progress;
}
