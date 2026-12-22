import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FlaskConical,
  LogOut,
  Mail,
  Moon,
  Newspaper,
  Radio,
  ScrollText,
  Settings,
  Sun,
  Users,
} from "lucide-react";
import { useTheme } from "next-themes";
import { NavLink, Outlet, useLocation } from "react-router";
import type { AppInfo } from "../../shared/api";
import { NEWSLETTER_NAME } from "../../shared/constants";
import { AUTH_STATE_KEY, AuthGate } from "@/components/auth-gate";
import { ErrorPanel } from "@/components/state-panels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

export const APP_INFO_KEY = ["app", "info"] as const;

const nav = [
  { to: "/subscribers", label: "Subscribers", icon: Users },
  { to: "/newsletters", label: "Newsletters", icon: Newspaper },
  { to: "/welcome", label: "Welcome sequence", icon: Mail },
  { to: "/mail-log", label: "Mail log", icon: ScrollText },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

export function AppLayout() {
  return (
    <AuthGate>
      <SidebarProvider>
        <AuthenticatedShell />
      </SidebarProvider>
    </AuthGate>
  );
}

function AuthenticatedShell() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const { resolvedTheme, setTheme } = useTheme();
  const { setOpenMobile } = useSidebar();
  const isDark = resolvedTheme !== "light";

  const appQuery = useQuery({
    queryKey: APP_INFO_KEY,
    queryFn: () => api<AppInfo>("/app"),
  });

  const signOut = useMutation({
    mutationFn: () => api<void>("/auth/sign-out", { method: "POST" }),
    onSuccess: async () => {
      queryClient.clear();
      await queryClient.invalidateQueries({ queryKey: AUTH_STATE_KEY });
    },
  });

  const appInfo = appQuery.data;
  const isTest = appInfo?.environment === "test";
  const currentSection = nav.find((item) => location.pathname.startsWith(item.to))?.label ?? NEWSLETTER_NAME;

  return (
    <>
      <Sidebar collapsible="offcanvas">
        <SidebarHeader className="px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight">{NEWSLETTER_NAME}</div>
              <div className="truncate text-xs text-muted-foreground">Admin</div>
            </div>
            <EnvironmentBadge appInfo={appInfo} isPending={appQuery.isPending} />
          </div>
        </SidebarHeader>
        <Separator />
        <SidebarContent className="px-2 py-3">
          <SidebarGroup className="p-0">
            <SidebarGroupContent>
              <SidebarMenu>
                {nav.map(({ to, label, icon: Icon }) => {
                  const isActive = location.pathname === to || location.pathname.startsWith(`${to}/`);
                  return (
                    <SidebarMenuItem key={to}>
                      <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
                        <NavLink to={to} onClick={() => setOpenMobile(false)}>
                          <Icon className="size-4" />
                          <span>{label}</span>
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <Separator />
        <SidebarFooter className="gap-1 p-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 font-normal text-muted-foreground hover:text-foreground"
            onClick={() => setTheme(isDark ? "light" : "dark")}
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            <span>{isDark ? "Light theme" : "Dark theme"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 font-normal text-muted-foreground hover:text-foreground"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
          >
            <LogOut className="size-4" />
            <span>{signOut.isPending ? "Signing out…" : "Sign out"}</span>
          </Button>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="h-4" />
            <span className="truncate text-sm font-medium">{currentSection}</span>
          </div>
          <div className="flex items-center gap-2">
            <EnvironmentBadge appInfo={appInfo} isPending={appQuery.isPending} />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setTheme(isDark ? "light" : "dark")}
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>
        </header>

        {isTest ? (
          <div
            role="status"
            className="border-b border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-950 dark:text-amber-200 sm:px-6"
          >
            <div className="mx-auto flex max-w-6xl items-start gap-2.5">
              <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <p className="leading-relaxed">
                <span className="font-semibold">Test environment:</span> Confirmation and welcome emails go to
                Brevo&apos;s sandbox and appear only in the Mail log. Newsletter Send delivers to{" "}
                <span className="font-medium">{appInfo.listName}</span>.
              </p>
            </div>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {appQuery.isError ? (
            <ErrorPanel
              title="Could not load app configuration"
              message={appQuery.error.message}
              onRetry={() => appQuery.refetch()}
              isRetrying={appQuery.isFetching}
            />
          ) : (
            <Outlet />
          )}
        </main>
      </SidebarInset>
    </>
  );
}

function EnvironmentBadge({ appInfo, isPending }: { appInfo?: AppInfo; isPending: boolean }) {
  if (isPending) {
    return <Skeleton className="h-5 w-14 rounded-full" />;
  }
  if (!appInfo) return null;

  if (appInfo.environment === "test") {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      >
        <FlaskConical className="size-3" />
        Test
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    >
      <Radio className="size-3" />
      Live
    </Badge>
  );
}
