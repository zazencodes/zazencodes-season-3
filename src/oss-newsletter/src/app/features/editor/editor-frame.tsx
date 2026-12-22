import { AlertCircle, ArrowLeft, Check, Eye, FlaskConical, Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { SaveState } from "./use-autosave";

export function SaveIndicator(props: { state: SaveState; onRetry: () => void }) {
  const { state } = props;
  if (state.kind === "error") {
    return (
      <span className="flex items-center gap-1.5 text-sm text-destructive" title={state.message}>
        <AlertCircle className="size-4" />
        <span className="max-w-72 truncate">Not saved: {state.message}</span>
        <Button variant="link" size="sm" className="h-auto p-0 text-destructive underline" onClick={props.onRetry}>
          Retry
        </Button>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground" aria-live="polite">
      {state.kind === "saved" && <Check className="size-4" />}
      {state.kind === "saving" && <Loader2 className="size-4 animate-spin" />}
      {state.kind === "saved" ? "Saved" : state.kind === "saving" ? "Saving…" : "Editing…"}
    </span>
  );
}

/** Send test: flushes unsaved changes, then sends through Brevo to its test list. */
export function SendTestButton(props: { send: () => Promise<void> }) {
  const [state, setState] = useState<{ kind: "idle" | "sending" | "sent" } | { kind: "error"; message: string }>({ kind: "idle" });
  return (
    <div className="flex items-center gap-2">
      {state.kind === "sent" && <span className="text-sm text-muted-foreground">Sent to Brevo's test list</span>}
      {state.kind === "error" && (
        <span className="max-w-72 truncate text-sm text-destructive" title={state.message}>
          Send test failed: {state.message}
        </span>
      )}
      <Button
        variant="outline"
        disabled={state.kind === "sending"}
        onClick={async () => {
          setState({ kind: "sending" });
          try {
            await props.send();
            setState({ kind: "sent" });
          } catch (error) {
            setState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
          }
        }}
      >
        {state.kind === "sending" ? <Loader2 className="animate-spin" /> : <FlaskConical />}
        Send test
      </Button>
    </div>
  );
}

export function PreviewButton(props: { onClick: () => void }) {
  return (
    <Button variant="outline" onClick={props.onClick}>
      <Eye />
      Preview
    </Button>
  );
}

/** The editor screen: a quiet top bar with back link, state and actions, then the writing surface. */
export function EditorFrame(props: {
  backTo: string;
  backLabel: string;
  status: ReactNode;
  actions: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <header className="sticky top-0 z-20 -mx-2 flex h-14 items-center justify-between gap-3 border-b bg-background/95 px-2 backdrop-blur">
        <div className="flex min-w-0 items-center gap-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link to={props.backTo}>
              <ArrowLeft />
              {props.backLabel}
            </Link>
          </Button>
          {props.status}
        </div>
        <div className="flex items-center gap-2">{props.actions}</div>
      </header>
      {props.notice && <div className="mx-auto w-full max-w-3xl pt-8">{props.notice}</div>}
      <div className="pt-10">{props.children}</div>
    </div>
  );
}

export function EditorSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 pt-16">
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="mt-10 h-9 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  );
}

export function ErrorState(props: { title: string; message: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-24 text-center">
      <AlertCircle className="size-6 text-destructive" />
      <p className="font-medium">{props.title}</p>
      <p className="text-sm text-muted-foreground">{props.message}</p>
      {props.action && <div className="mt-3">{props.action}</div>}
    </div>
  );
}
