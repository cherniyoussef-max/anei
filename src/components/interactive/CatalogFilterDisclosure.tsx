"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function CatalogFilterDisclosure({ children }: { children: ReactNode }) {
  const disclosure = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 761px)");

    function adaptToViewport() {
      if (disclosure.current) disclosure.current.open = desktop.matches;
    }

    adaptToViewport();
    desktop.addEventListener("change", adaptToViewport);
    return () => desktop.removeEventListener("change", adaptToViewport);
  }, []);

  return <details ref={disclosure}>{children}</details>;
}
