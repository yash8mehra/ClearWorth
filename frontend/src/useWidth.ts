import { useLayoutEffect, useRef, useState } from "react";

/** The width of an element, kept up to date, so a graph can draw text at its real size. */
export function useWidth<T extends HTMLElement>(initial = 960) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !("ResizeObserver" in window)) return;
    // Rounded down, because a graph even part of a pixel too wide makes the page scroll sideways.
    const measure = () => setWidth(Math.floor(element.getBoundingClientRect().width) || initial);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [initial]);
  return [ref, width] as const;
}
