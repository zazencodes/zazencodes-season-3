import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Mail,
  MapPin,
  Radio,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { AppInfo, BrevoStatus } from "../../shared/api";
import { FOOTER_ADDRESS_LINES, NEWSLETTER_NAME, SENDER } from "../../shared/constants";
import { ErrorPanel, PageHeader } from "@/components/state-panels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { APP_INFO_KEY } from "./layout";

export function SettingsPage() {
  const appQuery = useQuery({
    queryKey: APP_INFO_KEY,
    queryFn: () => api<AppInfo>("/app"),
  });

  const brevoQuery = useQuery({
    queryKey: ["brevo", "status"],
    queryFn: () => api<BrevoStatus>("/brevo/status"),
  });

  const appInfo = appQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Environment configuration, Brevo sending status, sender identity, and email footer."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              {appInfo?.environment === "live" ? (
                <Radio className="size-4 text-emerald-500" />
              ) : (
                <FlaskConical className="size-4 text-amber-500" />
              )}
              Environment
            </CardTitle>
            <CardDescription>Active runtime and target Brevo list for this admin session.</CardDescription>
          </CardHeader>
          <CardContent>
            {appQuery.isPending ? (
              <div className="space-y-3">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-56" />
              </div>
            ) : appQuery.isError ? (
              <ErrorPanel
                title="Could not load environment"
                message={appQuery.error.message}
                onRetry={() => appQuery.refetch()}
                isRetrying={appQuery.isFetching}
              />
            ) : (
              <dl className="divide-y text-sm">
                <SettingRow label="Mode">
                  {appQuery.data.environment === "test" ? (
                    <Badge
                      variant="outline"
                      className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    >
                      Test
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    >
                      Live
                    </Badge>
                  )}
                </SettingRow>
                <SettingRow label="Brevo list">
                  <span className="font-medium">{appQuery.data.listName}</span>
                </SettingRow>
                <SettingRow label="Public URL">
                  <a
                    href={appQuery.data.publicBaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-xs text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
                  >
                    {appQuery.data.publicBaseUrl}
                  </a>
                </SettingRow>
              </dl>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="size-4 text-muted-foreground" />
                Brevo status
              </CardTitle>
              <CardDescription>API key, domain authentication, and sender verification.</CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => brevoQuery.refetch()}
              disabled={brevoQuery.isFetching}
            >
              <RefreshCw className={brevoQuery.isFetching ? "size-3 animate-spin" : "size-3"} />
              Recheck
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {brevoQuery.isPending ? (
              <div className="space-y-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : brevoQuery.isError ? (
              <ErrorPanel
                title="Could not check Brevo status"
                message={brevoQuery.error.message}
                onRetry={() => brevoQuery.refetch()}
                isRetrying={brevoQuery.isFetching}
              />
            ) : (
              <>
                <dl className="divide-y text-sm">
                  <SettingRow label="API key">
                    <StatusCheck ok={brevoQuery.data.apiKey === "valid"} okLabel="Valid" badLabel="Invalid" />
                  </SettingRow>
                  <SettingRow label="Sending domain">
                    <StatusCheck
                      ok={brevoQuery.data.sendingDomainAuthenticated}
                      okLabel="Authenticated"
                      badLabel="Not authenticated"
                    />
                  </SettingRow>
                  <SettingRow label="Sender">
                    <StatusCheck ok={brevoQuery.data.senderVerified} okLabel="Verified" badLabel="Not verified" />
                  </SettingRow>
                  <SettingRow label="Brevo list ID">
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {brevoQuery.data.listId !== null ? `#${brevoQuery.data.listId}` : "Not created"}
                    </span>
                  </SettingRow>
                </dl>

                {brevoQuery.data.problems.length > 0 ? (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 p-3.5 text-sm"
                  >
                    <div className="mb-1.5 flex items-center gap-2 font-medium text-destructive">
                      <AlertTriangle className="size-4 shrink-0" />
                      <span>Problems preventing sending</span>
                    </div>
                    <ul className="list-disc space-y-1 pl-5 text-xs text-destructive/90">
                      {brevoQuery.data.problems.map((problem, index) => (
                        <li key={index}>{problem}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>Brevo is configured and ready to send.</span>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Mail className="size-4 text-muted-foreground" />
              Sender
            </CardTitle>
            <CardDescription>Identity shown in the From field of every email.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm">
              <SettingRow label="Name">
                <span className="font-medium">{SENDER.name}</span>
              </SettingRow>
              <SettingRow label="Email">
                <span className="font-mono text-xs">{SENDER.email}</span>
              </SettingRow>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="size-4 text-muted-foreground" />
              Email footer
            </CardTitle>
            <CardDescription>Included at the bottom of every welcome email and newsletter.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="font-medium">{NEWSLETTER_NAME}</div>
            <Separator />
            <address className="not-italic leading-relaxed text-muted-foreground">
              {FOOTER_ADDRESS_LINES.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </address>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function StatusCheck({ ok, okLabel, badLabel }: { ok: boolean; okLabel: string; badLabel: string }) {
  return ok ? (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
      <CheckCircle2 className="size-3.5" />
      {okLabel}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
      <XCircle className="size-3.5" />
      {badLabel}
    </span>
  );
}
