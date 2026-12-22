import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Toaster } from "./components/ui/sonner";
import { ApiRequestError } from "./lib/api";
import { AppLayout } from "./routes/layout";
import { MailLogPage } from "./routes/mail-log";
import { NewslettersPage } from "./routes/newsletters";
import { SettingsPage } from "./routes/settings";
import { SubscribersPage } from "./routes/subscribers";
import { WelcomePage } from "./routes/welcome";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
    },
  },
});

// Route ownership: layout, subscribers, mail-log, settings -> app shell lane;
// newsletters, welcome -> editor lane. Lanes add nested routes in their own files.
const router = createBrowserRouter([
  {
    path: "/",
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/subscribers" replace /> },
      { path: "subscribers", element: <SubscribersPage /> },
      { path: "newsletters/*", element: <NewslettersPage /> },
      { path: "welcome/*", element: <WelcomePage /> },
      { path: "mail-log", element: <MailLogPage /> },
      { path: "settings", element: <SettingsPage /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} storageKey="relink-theme">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
