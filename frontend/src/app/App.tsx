import { useEffect } from "react";
import { MatrixWindow } from "../features/matrix/MatrixWindow";
import { startUiPrefs } from "../stores/uiPrefsStore";
import { MainStudio } from "./MainStudio";
import { useHashRoute } from "./useHashRoute";

/**
 * Root component: one bundle, two native windows told apart by the URL hash. Both load the
 * interface preferences and follow soniae:ui:prefs, so a change made in one window shows in both.
 */
export function App() {
  const route = useHashRoute();
  useEffect(() => startUiPrefs(), []);
  if (route === "/matrix") return <MatrixWindow />;
  return <MainStudio />;
}
