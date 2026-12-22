import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { WelcomeUpdate } from "../../../shared/api";
import type { WelcomeEmail } from "../../../shared/types";
import { EditorFrame, EditorSkeleton, ErrorState, PreviewButton, SaveIndicator, SendTestButton } from "../editor/editor-frame";
import { EmailEditor } from "../editor/email-editor";
import { formatDateTime } from "../editor/format";
import { PreviewDialog } from "../editor/preview-dialog";
import { type EmailFields, useAutosave } from "../editor/use-autosave";

function timing(email: WelcomeEmail): string {
  if (email.position === 1) return email.delayDays === 0 ? "Sent on confirmation" : `${email.delayDays} days after confirmation`;
  return `${email.delayDays} ${email.delayDays === 1 ? "day" : "days"} after email ${email.position - 1}`;
}

const useWelcomeEmails = () => useQuery({ queryKey: ["welcome"], queryFn: () => api<WelcomeEmail[]>("/welcome") });

export function WelcomeList() {
  const list = useWelcomeEmails();
  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="pb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome sequence</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Three emails, starting the moment someone confirms. Edits apply to emails sent from then on.
        </p>
      </div>
      {list.isPending && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      )}
      {list.isError && (
        <ErrorState
          title="The welcome sequence could not be loaded"
          message={list.error.message}
          action={<Button variant="outline" onClick={() => list.refetch()}>Try again</Button>}
        />
      )}
      {list.data && (
        <ol className="relative space-y-3">
          {list.data.map((email) => (
            <li key={email.position}>
              <Link
                to={`/welcome/${email.position}`}
                className="group flex items-center gap-5 rounded-lg border p-5 transition-colors hover:bg-accent/40"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold tabular-nums">
                  {email.position}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{timing(email)}</p>
                  <p className="mt-1 truncate font-medium">{email.subject || "No subject"}</p>
                  <p className="truncate text-sm text-muted-foreground">{email.previewText}</p>
                </div>
                <span className="hidden text-xs text-muted-foreground sm:block">Edited {formatDateTime(email.updatedAt)}</span>
                <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function WelcomeEditor() {
  const position = Number(useParams().position);
  const list = useWelcomeEmails();
  if (list.isPending) return <EditorSkeleton />;
  if (list.isError) return <ErrorState title="This welcome email could not be loaded" message={list.error.message} />;
  const email = list.data.find((e) => e.position === position);
  if (!email) return <ErrorState title="Not found" message={`There is no welcome email ${position}.`} />;
  return <Loaded key={position} initial={email} />;
}

function Loaded(props: { initial: WelcomeEmail }) {
  const queryClient = useQueryClient();
  const { position } = props.initial;
  const [fields, setFields] = useState<EmailFields>(props.initial);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  const autosave = useAutosave(async (update: WelcomeUpdate) => {
    await api<WelcomeEmail>(`/welcome/${position}`, { method: "PATCH", body: update });
    void queryClient.invalidateQueries({ queryKey: ["welcome"] });
  });

  return (
    <EditorFrame
      backTo="/welcome"
      backLabel="Welcome sequence"
      status={
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">
            Email {position} · <span className="text-muted-foreground">{timing(props.initial)}</span>
          </span>
          <SaveIndicator state={autosave.state} onRetry={() => autosave.flush().catch(() => {})} />
        </div>
      }
      actions={
        <>
          <PreviewButton onClick={() => setPreviewOpen(true)} />
          <SendTestButton
            send={async () => {
              await autosave.flush();
              await api<void>(`/welcome/${position}/send-test`, { method: "POST" });
            }}
          />
        </>
      }
      notice={editorError ? <p className="text-sm text-destructive">{editorError}</p> : undefined}
    >
      <EmailEditor
        initial={fields}
        editable
        onChange={(update) => {
          setFields((f) => ({ ...f, ...update }));
          setEditorError(null);
          autosave.change(update);
        }}
        onError={setEditorError}
      />
      <PreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} request={{ ...fields, kind: "welcome" }} />
    </EditorFrame>
  );
}
