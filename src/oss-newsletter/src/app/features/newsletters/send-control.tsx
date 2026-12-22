import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, RotateCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import type { SendCheck } from "../../../shared/api";
import { contentBlockers, EMPTY_BODY, EMPTY_SUBJECT } from "../../../shared/send-blockers";
import type { Newsletter } from "../../../shared/types";
import type { EmailFields } from "../editor/use-autosave";

/**
 * The Send button, disabled with its reasons beside it. Subject and body are
 * checked live as you type; the list and Brevo blockers come from send-check,
 * fetched when the draft opens and again once each save has settled.
 */
export function SendControl(props: {
  newsletter: Newsletter;
  fields: EmailFields;
  saveSettled: boolean;
  onSend: () => void;
}) {
  const { newsletter } = props;
  const check = useQuery({
    queryKey: ["send-check", newsletter.id, newsletter.updatedAt],
    queryFn: () => api<SendCheck>(`/newsletters/${newsletter.id}/send-check`),
    enabled: props.saveSettled,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const serverBlockers = check.data?.blockers.filter((b) => b !== EMPTY_SUBJECT && b !== EMPTY_BODY) ?? [];
  const blockers = [...contentBlockers(props.fields), ...serverBlockers];
  const reason = check.isError
    ? `Send check failed: ${check.error.message}`
    : blockers.length > 0
      ? blockers.length === 1
        ? blockers[0]
        : `${blockers[0]} (+${blockers.length - 1} more)`
      : check.data
        ? null
        : "Checking…";
  const retry = newsletter.status === "failed";

  return (
    <div className="flex min-w-0 items-center gap-2">
      {reason && (
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex max-w-80 min-w-0 cursor-default items-center gap-1.5 text-sm text-muted-foreground">
                {check.data || check.isError ? (
                  <AlertTriangle className="size-4 shrink-0 text-amber-500" />
                ) : (
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                )}
                <span className="truncate">{reason}</span>
              </span>
            </TooltipTrigger>
            {(blockers.length > 0 || check.isError) && (
              <TooltipContent side="bottom" className="max-w-sm">
                <p className="font-medium">Send is unavailable</p>
                <ul className="mt-1 list-disc pl-4">
                  {check.isError && <li>{check.error.message}</li>}
                  {blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
      )}
      <Button disabled={reason !== null} onClick={props.onSend}>
        {retry ? <RotateCw /> : <Send />}
        {retry ? "Retry send" : "Send"}
      </Button>
    </div>
  );
}
