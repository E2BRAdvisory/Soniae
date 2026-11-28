import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function snapshot(): string {
  return window.location.hash;
}

/** The route of the window from the URL hash: "#/matrix" gives "/matrix", empty gives "/". */
export function useHashRoute(): string {
  const hash = useSyncExternalStore(subscribe, snapshot, () => "");
  const route = hash.replace(/^#/, "");
  return route === "" ? "/" : route;
}
