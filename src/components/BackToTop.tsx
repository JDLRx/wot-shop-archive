"use client";

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

const SHOW_AFTER_PX = 360;

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let frameId = 0;

    const syncVisibility = () => {
      frameId = 0;
      const shouldShow = window.scrollY > SHOW_AFTER_PX;
      setVisible((prev) => (prev === shouldShow ? prev : shouldShow));
    };

    const onScroll = () => {
      if (frameId === 0) {
        frameId = window.requestAnimationFrame(syncVisibility);
      }
    };

    syncVisibility();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frameId !== 0) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  const handleClick = () => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Back to top"
      title="Back to top"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      className={[
        "fixed z-40 bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] sm:bottom-6 sm:right-6",
        "inline-flex h-11 w-11 sm:h-10 sm:w-auto sm:px-3.5 items-center justify-center gap-1.5",
        "rounded-full border bg-card/90 text-foreground shadow-md backdrop-blur-md",
        "transition-all duration-200 hover:bg-accent hover:shadow-lg active:scale-95",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        "dark:bg-background/90",
        visible
          ? "opacity-100 translate-y-0 pointer-events-auto"
          : "opacity-0 translate-y-3 pointer-events-none",
      ].join(" ")}
    >
      <ArrowUp className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline text-xs font-medium">Top</span>
    </button>
  );
}
