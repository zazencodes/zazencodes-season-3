import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { NewsletterUpdate } from "../../../shared/api";
import type { Newsletter } from "../../../shared/types";
import { EditorFrame, EditorSkeleton, ErrorState, PreviewButton, SaveIndicator, SendTestButton } from "../editor/editor-frame";
import { EmailEditor } from "../editor/email-editor";
import { formatDateTime } from "../editor/format";
import { PreviewDialog } from "../editor/preview-dialog";
import { type EmailFields, useAutosave } from "../editor/use-autosave";
import { StatusBadge } from "./newsletter-list";
import { SendControl } from "./send-control";
import { SendDialog } from "./send-dialog";

export function NewsletterEditor() {
  const id = Number(useParams().id);
  const query = useQuery({ queryKey: ["newsletter", id], queryFn: () => api<Newsletter>(`/newsletters/${id}`) });
  if (query.isPending) return <EditorSkeleton />;
  if (query.isError) {
    return <ErrorState title="This newsletter could not be loaded" message={query.error.message} />;
  }
  return <Loaded key={query.data.id} initial={query.data} />;
}

function Loaded(props: { initial: Newsletter }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [newsletter, setNewsletter] = useState(props.initial);
  const [fields, setFields] = useState<EmailFields>(props.initial);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const editable = newsletter.status === "draft";

  const autosave = useAutosave(async (update: NewsletterUpdate) => {
    const saved = await api<Newsletter>(`/newsletters/${newsletter.id}`, { method: "PATCH", body: update });
    setNewsletter(saved);
    void queryClient.invalidateQueries({ queryKey: ["newsletters"] });
  });

  const duplicate = useMutation({
    mutationFn: () => api<Newsletter>(`/newsletters/${newsletter.id}/duplicate`, { method: "POST" }),
    onSuccess: (n) => navigate(`/newsletters/${n.id}`),
  });

  const onChange = (update: Partial<EmailFields>) => {
    setFields((f) => ({ ...f, ...update }));
    setEditorError(null);
    autosave.change(update);
  };

  const status = editable ? (
    <SaveIndicator state={autosave.state} onRetry={() => autosave.flush().catch(() => {})} />
  ) : (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <StatusBadge status={newsletter.status} />
      {newsletter.status === "sent" && (
        <span>
          {formatDateTime(newsletter.sentAt!)} · {newsletter.listName} · {newsletter.recipientCount!.toLocaleString()} recipients
        </span>
      )}
    </div>
  );

  const actions = (
    <>
      <PreviewButton onClick={() => setPreviewOpen(true)} />
      {editable && (
        <SendTestButton
          send={async () => {
            await autosave.flush();
            await api<void>(`/newsletters/${newsletter.id}/send-test`, { method: "POST" });
          }}
        />
      )}
      {newsletter.status !== "draft" && (
        <Button variant="outline" onClick={() => duplicate.mutate()} disabled={duplicate.isPending}>
          <Copy />
          Duplicate into a draft
        </Button>
      )}
      {(editable || newsletter.status === "failed") && (
        <SendControl
          newsletter={newsletter}
          fields={fields}
          saveSettled={!editable || autosave.state.kind === "saved"}
          onSend={() => setSendOpen(true)}
        />
      )}
    </>
  );

  const notice =
    newsletter.status === "failed" ? (
      <div className="flex gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="font-medium">The send failed</p>
          <p className="mt-1 text-muted-foreground">{newsletter.failureReason}</p>
          <p className="mt-2 text-muted-foreground">
            Retrying checks Brevo's campaign first and never sends again what Brevo already sent.
          </p>
        </div>
      </div>
    ) : (
      (editorError ?? duplicate.error) && (
        <p className="text-sm text-destructive">{editorError ?? duplicate.error?.message}</p>
      )
    );

  return (
    <EditorFrame backTo="/newsletters" backLabel="Newsletters" status={status} actions={actions} notice={notice || undefined}>
      <EmailEditor key={editable ? "edit" : "read"} initial={fields} editable={editable} onChange={onChange} onError={setEditorError} />
      <PreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        request={{ ...fields, kind: "newsletter" }}
      />
      <SendDialog
        newsletter={{ ...newsletter, subject: fields.subject }}
        open={sendOpen}
        onOpenChange={setSendOpen}
        beforeCheck={() => (editable ? autosave.flush() : Promise.resolve())}
        onSent={(n) => {
          setNewsletter(n);
          void queryClient.invalidateQueries({ queryKey: ["newsletters"] });
          void queryClient.invalidateQueries({ queryKey: ["newsletter", n.id] });
        }}
      />
    </EditorFrame>
  );
}
