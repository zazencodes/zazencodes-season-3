import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Send } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { SendCheck, SendRequest } from "../../../shared/api";
import type { Newsletter } from "../../../shared/types";

/**
 * Checks the newsletter can be sent and shows the subject, list and exact
 * recipient count. Confirming sends it once; a retry of a failed send says
 * that Brevo's campaign is checked before anything is repeated.
 */
export function SendDialog(props: {
  newsletter: Newsletter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  beforeCheck: () => Promise<void>;
  onSent: (newsletter: Newsletter) => void;
}) {
  const { newsletter } = props;
  const retry = newsletter.status === "failed";
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = useQuery({
    queryKey: ["send-check-confirm", newsletter.id, props.open],
    enabled: props.open,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      await props.beforeCheck();
      return api<SendCheck>(`/newsletters/${newsletter.id}/send-check`);
    },
  });

  const send = async () => {
    if (!check.data) return;
    setSending(true);
    setError(null);
    try {
      const body: SendRequest = { recipientCount: check.data.recipientCount };
      const result = await api<Newsletter>(`/newsletters/${newsletter.id}/send`, { method: "POST", body });
      props.onSent(result);
      props.onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void check.refetch();
    } finally {
      setSending(false);
    }
  };

  const ready = check.data && check.data.blockers.length === 0;
  return (
    <AlertDialog open={props.open} onOpenChange={(open) => !sending && props.onOpenChange(open)}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{retry ? "Retry this send?" : "Send this newsletter?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {retry
              ? "Brevo's campaign is checked first. If Brevo already sent it, nothing is sent again."
              : "It goes to every Subscribed person on the list, once."}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {check.isPending && (
          <div className="space-y-2">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        )}
        {check.isError && <p className="text-sm text-destructive">Could not check the send: {check.error.message}</p>}
        {check.data && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-md border p-4 text-sm">
            <dt className="text-muted-foreground">Subject</dt>
            <dd className="font-medium break-words">{newsletter.subject || "—"}</dd>
            <dt className="text-muted-foreground">List</dt>
            <dd className="font-medium">{check.data.listName}</dd>
            <dt className="text-muted-foreground">Recipients</dt>
            <dd className="font-medium tabular-nums">{check.data.recipientCount.toLocaleString()}</dd>
          </dl>
        )}
        {check.data && check.data.blockers.length > 0 && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4" /> Send is unavailable
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-6 text-muted-foreground">
              {check.data.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={sending}>Cancel</AlertDialogCancel>
          <Button disabled={!ready || sending} onClick={send}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
            {sending
              ? "Sending…"
              : ready
                ? `${retry ? "Retry send" : "Send"} to ${check.data!.recipientCount.toLocaleString()}`
                : "Send"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
