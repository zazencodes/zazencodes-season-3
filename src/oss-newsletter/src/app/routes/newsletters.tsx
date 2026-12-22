// Owned by the editor lane.
import { Route, Routes } from "react-router";
import { NewsletterEditor } from "../features/newsletters/newsletter-editor";
import { NewsletterList } from "../features/newsletters/newsletter-list";

export function NewslettersPage() {
  return (
    <Routes>
      <Route index element={<NewsletterList />} />
      <Route path=":id" element={<NewsletterEditor />} />
    </Routes>
  );
}
