import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Eye, Monitor, RefreshCw, ScrollText, Smartphone } from "lucide-react";
import { useState } from "react";
import type { MailLogEntry } from "../../shared/api";
import type { MailType } from "../../shared/types";
import { EmptyPanel, ErrorPanel, PageHeader, formatDateTime } from "@/components/state-panels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";

const MAIL_TYPE_LABEL: Record<MailType, string> = {
  confirmation: "Confirmation",
  welcome_1: "Welcome 1",
  welcome_2: "Welcome 2",
  welcome_3: "Welcome 3",
};

/**
 * Injects `<base target="_blank">` so links inside the sandboxed preview iframe
 * (including confirmation links in Test) open in a new tab instead of navigating
 * inside the iframe.
 */
export function prepareEmailPreviewHtml(html: string): string {
  const baseTag = '<base target="_blank" rel="noopener">';
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
  }
  return `${baseTag}${html}`;
}

async function fetchMailHtml(id: number): Promise<string> {
  const response = await fetch(`/api/mail-log/${id}/html`);
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(body.error ?? response.statusText);
  }
  return response.text();
}

export function MailLogPage() {
  const [selected, setSelected] = useState<MailLogEntry | null>(null);

  const logQuery = useQuery({
    queryKey: ["mail-log"],
    queryFn: () => api<MailLogEntry[]>("/mail-log"),
  });

  const entries = logQuery.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mail log"
        description="Every confirmation and welcome email sent. Open any entry to inspect the exact HTML and click its links."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => logQuery.refetch()}
            disabled={logQuery.isFetching}
          >
            <RefreshCw className={logQuery.isFetching ? "size-3.5 animate-spin" : "size-3.5"} />
            Refresh
          </Button>
        }
      />

      {logQuery.isPending ? (
        <MailLogLoading />
      ) : logQuery.isError ? (
        <ErrorPanel
          title="Could not load mail log"
          message={logQuery.error.message}
          onRetry={() => logQuery.refetch()}
          isRetrying={logQuery.isFetching}
        />
      ) : entries.length === 0 ? (
        <EmptyPanel
          icon={<ScrollText className="size-5" />}
          title="No emails logged yet"
          description="Confirmation and welcome emails will appear here as they are sent. In Test, open a confirmation email here to click its link."
        />
      ) : (
        <Card className="overflow-hidden py-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Recipient</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="w-28 pr-4 text-right">Preview</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow
                    key={entry.id}
                    className="cursor-pointer"
                    onClick={() => setSelected(entry)}
                  >
                    <TableCell className="pl-4">
                      <div className="font-medium">{entry.recipient}</div>
                      <div className="max-w-xs truncate text-xs text-muted-foreground">{entry.subject}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-normal">
                        {MAIL_TYPE_LABEL[entry.type]}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {formatDateTime(entry.sentAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {entry.result === "accepted" ? (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          >
                            Accepted
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-destructive/30 bg-destructive/10 text-destructive"
                          >
                            Failed
                          </Badge>
                        )}
                        {entry.error ? (
                          <span className="max-w-xs truncate text-xs text-destructive" title={entry.error}>
                            {entry.error}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelected(entry);
                        }}
                      >
                        <Eye className="size-3.5" />
                        Open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      <MailPreviewDialog entry={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

function MailPreviewDialog({ entry, onClose }: { entry: MailLogEntry | null; onClose: () => void }) {
  const [viewport, setViewport] = useState<"desktop" | "phone">("desktop");

  const htmlQuery = useQuery({
    queryKey: ["mail-log", entry?.id, "html"],
    queryFn: () => fetchMailHtml(entry!.id),
    enabled: entry !== null,
  });

  return (
    <Dialog open={entry !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-4 sm:max-w-4xl">
        {entry ? (
          <>
            <DialogHeader className="pr-8 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="font-normal">
                  {MAIL_TYPE_LABEL[entry.type]}
                </Badge>
                {entry.result === "accepted" ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  >
                    Accepted
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="border-destructive/30 bg-destructive/10 text-destructive"
                  >
                    Failed
                  </Badge>
                )}
              </div>
              <DialogTitle className="pt-1 text-base">{entry.subject}</DialogTitle>
              <DialogDescription className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <span>To: {entry.recipient}</span>
                <span>Sent: {formatDateTime(entry.sentAt)}</span>
              </DialogDescription>
              {entry.error ? (
                <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {entry.error}
                </p>
              ) : null}
            </DialogHeader>

            <div className="flex flex-wrap items-center justify-between gap-2 border-y py-2">
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant={viewport === "desktop" ? "secondary" : "ghost"}
                  onClick={() => setViewport("desktop")}
                >
                  <Monitor className="size-3.5" />
                  Desktop
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={viewport === "phone" ? "secondary" : "ghost"}
                  onClick={() => setViewport("phone")}
                >
                  <Smartphone className="size-3.5" />
                  Phone
                </Button>
              </div>
              <Button type="button" size="xs" variant="outline" asChild>
                <a href={`/api/mail-log/${entry.id}/html`} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-3.5" />
                  Open HTML
                </a>
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40 p-3">
              {htmlQuery.isPending ? (
                <div className="space-y-3 p-4">
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <Skeleton className="h-10 w-40" />
                </div>
              ) : htmlQuery.isError ? (
                <ErrorPanel
                  title="Could not load email preview"
                  message={htmlQuery.error.message}
                  onRetry={() => htmlQuery.refetch()}
                  isRetrying={htmlQuery.isFetching}
                />
              ) : (
                <div
                  className={
                    viewport === "phone"
                      ? "mx-auto w-full max-w-[390px] overflow-hidden rounded-md border bg-white shadow-sm"
                      : "w-full overflow-hidden rounded-md border bg-white shadow-sm"
                  }
                >
                  <iframe
                    title={`Email preview: ${entry.subject}`}
                    srcDoc={prepareEmailPreviewHtml(htmlQuery.data)}
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    className="h-[55svh] w-full border-0 bg-white"
                  />
                </div>
              )}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MailLogLoading() {
  return (
    <Card className="py-0">
      <CardContent className="divide-y p-0">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-36" />
            </div>
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="hidden h-4 w-32 sm:block" />
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-8 w-16 rounded-md" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
