// Owned by the editor lane.
import { Route, Routes } from "react-router";
import { WelcomeEditor, WelcomeList } from "../features/welcome/welcome-screens";

export function WelcomePage() {
  return (
    <Routes>
      <Route index element={<WelcomeList />} />
      <Route path=":position" element={<WelcomeEditor />} />
    </Routes>
  );
}
