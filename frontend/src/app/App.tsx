import { MatrixWindow } from "../features/matrix/MatrixWindow";
import { MainStudio } from "./MainStudio";
import { useHashRoute } from "./useHashRoute";

/** Root component: one bundle, two native windows told apart by the URL hash. */
export function App() {
  const route = useHashRoute();
  if (route === "/matrix") return <MatrixWindow />;
  return <MainStudio />;
}
