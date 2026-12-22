import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, KeyRound, Loader2, Lock, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { type FormEvent, type ReactNode, useState } from "react";
import type { AuthState, SetupRequest, SignInRequest } from "../../shared/api";
import { NEWSLETTER_NAME } from "../../shared/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

const MIN_PASSWORD_LENGTH = 12;

export const AUTH_STATE_KEY = ["auth", "state"] as const;

export function AuthGate({ children }: { children: ReactNode }) {
  const authQuery = useQuery({
    queryKey: AUTH_STATE_KEY,
    queryFn: () => api<AuthState>("/auth/state"),
  });

  if (authQuery.isPending) {
    return (
      <AuthShell>
        <Card className="w-full max-w-sm">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Checking session…</p>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  if (authQuery.isError) {
    return (
      <AuthShell>
        <Card className="w-full max-w-sm border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertCircle className="size-4 text-destructive" />
              Unable to reach admin server
            </CardTitle>
            <CardDescription>{authQuery.error.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" variant="outline" onClick={() => authQuery.refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  if (!authQuery.data.ownerExists) {
    return <SetupScreen />;
  }

  if (!authQuery.data.signedIn) {
    return <SignInScreen />;
  }

  return <>{children}</>;
}

function AuthShell({ children }: { children: ReactNode }) {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme !== "light";

  return (
    <div className="relative flex min-h-svh flex-col items-center justify-center bg-background px-4 py-12">
      <div className="absolute top-4 right-4">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => setTheme(isDark ? "light" : "dark")}
        >
          {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </div>
      <div className="mb-8 text-center">
        <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">{NEWSLETTER_NAME}</p>
        <p className="mt-1 text-lg font-semibold tracking-tight">Admin</p>
      </div>
      {children}
    </div>
  );
}

function SetupScreen() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const setup = useMutation({
    mutationFn: (body: SetupRequest) => api<void>("/auth/setup", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AUTH_STATE_KEY });
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setValidationError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setValidationError("Passwords do not match.");
      return;
    }
    setup.mutate({ password });
  };

  const errorMessage = validationError ?? (setup.isError ? setup.error.message : null);

  return (
    <AuthShell>
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1.5">
          <div className="mb-1 flex size-9 items-center justify-center rounded-md border bg-muted text-foreground">
            <KeyRound className="size-4" />
          </div>
          <CardTitle className="text-lg">Set a password</CardTitle>
          <CardDescription>
            First run. Create the owner password to protect your local admin app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="setup-password">Password</Label>
              <Input
                id="setup-password"
                type="password"
                autoComplete="new-password"
                autoFocus
                required
                minLength={MIN_PASSWORD_LENGTH}
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={setup.isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-confirm">Confirm password</Label>
              <Input
                id="setup-confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                placeholder="Re-enter password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={setup.isPending}
              />
            </div>
            {errorMessage ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            ) : null}
            <Button type="submit" className="w-full" disabled={setup.isPending}>
              {setup.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Setting password…
                </>
              ) : (
                "Set password and continue"
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

function SignInScreen() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");

  const signIn = useMutation({
    mutationFn: (body: SignInRequest) => api<void>("/auth/sign-in", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AUTH_STATE_KEY });
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    signIn.mutate({ password });
  };

  return (
    <AuthShell>
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1.5">
          <div className="mb-1 flex size-9 items-center justify-center rounded-md border bg-muted text-foreground">
            <Lock className="size-4" />
          </div>
          <CardTitle className="text-lg">Sign in</CardTitle>
          <CardDescription>Enter your password to open {NEWSLETTER_NAME}.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="signin-password">Password</Label>
              <Input
                id="signin-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={signIn.isPending}
              />
            </div>
            {signIn.isError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{signIn.error.message}</span>
              </div>
            ) : null}
            <Button type="submit" className="w-full" disabled={signIn.isPending}>
              {signIn.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Signing in…
                </>
              ) : (
                "Sign in"
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
