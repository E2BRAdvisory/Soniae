import { lazy, useEffect } from "react";
import { startUiPrefs } from "../stores/uiPrefsStore";
import { LazyBoundary, LoadingFallback } from "./lazy";
import { useHashRoute } from "./useHashRoute";

// One bundle, two windows: each window downloads only its own code.
const MatrixWindow = lazy(() =>
  import("../features/matrix/MatrixWindow").then((m) => ({ default: m.MatrixWindow })),
);
const MainStudio = lazy(() => import("./MainStudio").then((m) => ({ default: m.MainStudio })));

/**
 * Root component: one bundle, two native windows told apart by the URL hash. Both load the
 * interface preferences and follow soniae:ui:prefs, so a change made in one window shows in both.
 */
export function App() {
  const route = useHashRoute();
  useEffect(() => startUiPrefs(), []);
  return (
    <LazyBoundary fallback={<LoadingFallback />}>
      {route === "/matrix" ? <MatrixWindow /> : <MainStudio />}
    </LazyBoundary>
  );
}
