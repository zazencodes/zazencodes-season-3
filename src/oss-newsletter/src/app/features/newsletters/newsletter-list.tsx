import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FilePlus2, Loader2, MoreHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import type { Newsletter } from "../../../shared/types";
import { ErrorState } from "../editor/editor-frame";
import { formatDateTime } from "../editor/format";

export function StatusBadge(props: { status: Newsletter["status"] }) {
  switch (props.status) {
    case "draft":
      return <Badge variant="secondary">Draft</Badge>;
    case "sending":
      return <Badge variant="outline">Sending</Badge>;
    case "sent":
      return <Badge variant="outline">Sent</Badge>;
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
  }
}

export function NewsletterList() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["newsletters"], queryFn: () => api<Newsletter[]>("/newsletters") });
  const [toDelete, setToDelete] = useState<Newsletter | null>(null);

  const create = useMutation({
    mutationFn: () => api<Newsletter>("/newsletters", { method: "POST" }),
    onSuccess: (n) => navigate(`/newsletters/${n.id}`),
  });
  const duplicate = useMutation({
    mutationFn: (id: number) => api<Newsletter>(`/newsletters/${id}/duplicate`, { method: "POST" }),
    onSuccess: (n) => navigate(`/newsletters/${n.id}`),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api<void>(`/newsletters/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setToDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["newsletters"] });
    },
  });

  const drafts = list.data?.filter((n) => n.status === "draft") ?? [];
  const sent = list.data?.filter((n) => n.status !== "draft") ?? [];
  const mutationError = create.error ?? duplicate.error ?? remove.error;

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="flex items-end justify-between gap-4 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Newsletters</h1>
          <p className="mt-1 text-sm text-muted-foreground">Write, preview and send to every Subscribed person.</p>
        </div>
        <Button onClick={() => create.mutate()} disabled={create.isPending}>
          {create.isPending ? <Loader2 className="animate-spin" /> : <FilePlus2 />}
          New draft
        </Button>
      </div>
      {mutationError && <p className="pb-4 text-sm text-destructive">{mutationError.message}</p>}

      {list.isPending && (
        <div className="space-y-2 pt-12">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      )}
      {list.isError && (
        <ErrorState
          title="Newsletters could not be loaded"
          message={list.error.message}
          action={<Button variant="outline" onClick={() => list.refetch()}>Try again</Button>}
        />
      )}
      {list.data && (
        <Tabs defaultValue="drafts">
          <TabsList>
            <TabsTrigger value="drafts">Drafts · {drafts.length}</TabsTrigger>
            <TabsTrigger value="sent">Sent · {sent.length}</TabsTrigger>
          </TabsList>
          <TabsContent value="drafts" className="pt-2">
            {drafts.length === 0 ? (
              <Empty title="No drafts" body="Start a new draft to write the next newsletter." />
            ) : (
              <Rows>
                {drafts.map((n) => (
                  <Row
                    key={n.id}
                    newsletter={n}
                    meta={`Edited ${formatDateTime(n.updatedAt)}`}
                    onDuplicate={() => duplicate.mutate(n.id)}
                    onDelete={() => setToDelete(n)}
                  />
                ))}
              </Rows>
            )}
          </TabsContent>
          <TabsContent value="sent" className="pt-2">
            {sent.length === 0 ? (
              <Empty title="Nothing sent yet" body="Newsletters you send appear here with their send time, list and recipients." />
            ) : (
              <Rows>
                {sent.map((n) => (
                  <Row
                    key={n.id}
                    newsletter={n}
                    meta={
                      n.status === "sent"
                        ? `${formatDateTime(n.sentAt!)} · ${n.listName} · ${n.recipientCount!.toLocaleString()} recipients`
                        : n.status === "failed"
                          ? (n.failureReason ?? "Failed")
                          : "Sending…"
                    }
                    onDuplicate={() => duplicate.mutate(n.id)}
                  />
                ))}
              </Rows>
            )}
          </TabsContent>
        </Tabs>
      )}

      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              “{toDelete?.subject || "Untitled draft"}” will be deleted. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => toDelete && remove.mutate(toDelete.id)}>
              Delete draft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Rows(props: { children: React.ReactNode }) {
  return <ul className="divide-y rounded-lg border">{props.children}</ul>;
}

function Row(props: { newsletter: Newsletter; meta: string; onDuplicate: () => void; onDelete?: () => void }) {
  const n = props.newsletter;
  return (
    <li className="group flex items-center gap-4 px-4 transition-colors hover:bg-accent/40">
      <Link to={`/newsletters/${n.id}`} className="min-w-0 flex-1 py-3.5">
        <div className="flex items-center gap-2">
          <span className={`truncate font-medium ${n.subject ? "" : "text-muted-foreground italic"}`}>
            {n.subject || "Untitled draft"}
          </span>
          {n.status !== "draft" && n.status !== "sent" && <StatusBadge status={n.status} />}
        </div>
        <p className={`mt-0.5 truncate text-sm ${n.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
          {props.meta}
        </p>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${n.subject || "untitled draft"}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={props.onDuplicate}>
            <Copy /> Duplicate{n.status === "draft" ? "" : " into a draft"}
          </DropdownMenuItem>
          {props.onDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={props.onDelete}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function Empty(props: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-16 text-center">
      <p className="font-medium">{props.title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{props.body}</p>
    </div>
  );
}
