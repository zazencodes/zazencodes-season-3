import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, Search, Trash2, UserPlus, Users, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import type { AddSubscriberRequest, Subscriber, SubscriberList } from "../../shared/api";
import type { SubscriberStatus } from "../../shared/types";
import { EmptyPanel, ErrorPanel, PageHeader, formatDate } from "@/components/state-panels";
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
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";

const STATUS_ORDER: SubscriberStatus[] = ["subscribed", "pending", "unsubscribed", "blocked"];

const STATUS_META: Record<
  SubscriberStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  subscribed: {
    label: "Subscribed",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    dotClass: "bg-emerald-500",
  },
  pending: {
    label: "Pending",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    dotClass: "bg-amber-500",
  },
  unsubscribed: {
    label: "Unsubscribed",
    badgeClass: "border-border bg-muted text-muted-foreground",
    dotClass: "bg-muted-foreground/60",
  },
  blocked: {
    label: "Blocked",
    badgeClass: "border-destructive/30 bg-destructive/10 text-destructive",
    dotClass: "bg-destructive",
  },
};

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function SubscribersPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<SubscriberStatus | "all">("all");
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 200);
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<Subscriber | null>(null);

  const queryParams = new URLSearchParams();
  if (statusFilter !== "all") queryParams.set("status", statusFilter);
  if (debouncedSearch) queryParams.set("q", debouncedSearch);
  const queryString = queryParams.toString();

  const subscribersQuery = useQuery({
    queryKey: ["subscribers", statusFilter, debouncedSearch],
    queryFn: () => api<SubscriberList>(`/subscribers${queryString ? `?${queryString}` : ""}`),
  });

  const removeMutation = useMutation({
    mutationFn: (id: number) => api<void>(`/subscribers/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      const removedEmail = removing?.email;
      setRemoving(null);
      toast.success(removedEmail ? `Removed ${removedEmail}` : "Subscriber removed");
      await queryClient.invalidateQueries({ queryKey: ["subscribers"] });
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const counts = subscribersQuery.data?.counts;
  const subscribers = subscribersQuery.data?.subscribers ?? [];
  const totalCount = counts
    ? counts.subscribed + counts.pending + counts.unsubscribed + counts.blocked
    : 0;
  const hasFilters = statusFilter !== "all" || debouncedSearch.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscribers"
        description="Manage people on your list, check confirmation status, and track welcome email progress."
        actions={
          <AddSubscriberDialog
            open={addOpen}
            onOpenChange={setAddOpen}
            onAdded={async (subscriber) => {
              toast.success(`Confirmation email sent to ${subscriber.email}`);
              await queryClient.invalidateQueries({ queryKey: ["subscribers"] });
            }}
          />
        }
      />

      {subscribersQuery.isPending ? (
        <SubscribersLoading />
      ) : subscribersQuery.isError ? (
        <ErrorPanel
          title="Could not load subscribers"
          message={subscribersQuery.error.message}
          onRetry={() => subscribersQuery.refetch()}
          isRetrying={subscribersQuery.isFetching}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {STATUS_ORDER.map((status) => {
              const meta = STATUS_META[status];
              const isSelected = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(isSelected ? "all" : status)}
                  className={`rounded-lg border p-4 text-left transition-colors ${
                    isSelected
                      ? "border-ring bg-accent/60"
                      : "border-border bg-card hover:border-foreground/20 hover:bg-accent/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">{meta.label}</span>
                    <span className={`size-2 rounded-full ${meta.dotClass}`} />
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                    {counts?.[status] ?? 0}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label="Search subscribers by email"
                placeholder="Search by email…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pr-8 pl-9"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchInput("")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-xs p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <Select
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value as SubscriberStatus | "all")}
              >
                <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses ({totalCount})</SelectItem>
                  {STATUS_ORDER.map((status) => (
                    <SelectItem key={status} value={status}>
                      {STATUS_META[status].label} ({counts?.[status] ?? 0})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatusFilter("all");
                    setSearchInput("");
                  }}
                >
                  Reset
                </Button>
              ) : null}
            </div>
          </div>

          {subscribers.length === 0 ? (
            hasFilters ? (
              <EmptyPanel
                icon={<Search className="size-5" />}
                title="No matching subscribers"
                description="No subscribers match your current search or status filter."
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setStatusFilter("all");
                      setSearchInput("");
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyPanel
                icon={<Users className="size-5" />}
                title="No subscribers yet"
                description="People who sign up on the public form or are added here will appear in this list."
                action={
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    <UserPlus className="size-4" />
                    Add subscriber
                  </Button>
                }
              />
            )
          ) : (
            <Card className="overflow-hidden py-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4">Email</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Signed up</TableHead>
                      <TableHead>Confirmed</TableHead>
                      <TableHead>Welcome</TableHead>
                      <TableHead className="w-20 pr-4 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {subscribers.map((subscriber) => {
                      const statusMeta = STATUS_META[subscriber.status];
                      return (
                        <TableRow key={subscriber.id}>
                          <TableCell className="pl-4 font-medium">{subscriber.email}</TableCell>
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              <Badge variant="outline" className={statusMeta.badgeClass}>
                                {statusMeta.label}
                              </Badge>
                              {subscriber.blockedReason ? (
                                <span className="text-[11px] text-muted-foreground">
                                  {subscriber.blockedReason === "hard_bounce"
                                    ? "Hard bounce"
                                    : "Spam complaint"}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {subscriber.source === "admin" ? "Added in the app" : "Sign-up page"}
                          </TableCell>
                          <TableCell className="tabular-nums text-muted-foreground">
                            {formatDate(subscriber.signedUpAt)}
                          </TableCell>
                          <TableCell className="tabular-nums text-muted-foreground">
                            {formatDate(subscriber.confirmedAt)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <span className="text-sm">{subscriber.welcomeSent} of 3</span>
                          </TableCell>
                          <TableCell className="pr-4 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Remove ${subscriber.email}`}
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => setRemoving(subscriber)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </Card>
          )}
        </>
      )}

      <AlertDialog open={removing !== null} onOpenChange={(open) => (!open ? setRemoving(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove subscriber?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes <span className="font-medium text-foreground">{removing?.email}</span> from the app
              and from Brevo, and cancels any remaining welcome emails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removeMutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (removing) removeMutation.mutate(removing.id);
              }}
            >
              {removeMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Removing…
                </>
              ) : (
                "Remove"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AddSubscriberDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (subscriber: Subscriber) => Promise<void>;
}) {
  const [email, setEmail] = useState("");

  const addMutation = useMutation({
    mutationFn: (body: AddSubscriberRequest) => api<Subscriber>("/subscribers", { method: "POST", body }),
    onSuccess: async (subscriber) => {
      setEmail("");
      onOpenChange(false);
      await onAdded(subscriber);
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setEmail("");
      addMutation.reset();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    addMutation.mutate({ email: trimmed });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus className="size-4" />
          Add subscriber
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add subscriber</DialogTitle>
          <DialogDescription>
            They will receive a confirmation email and appear as Pending until they confirm.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="add-subscriber-email">Email address</Label>
            <Input
              id="add-subscriber-email"
              type="email"
              required
              autoFocus
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={addMutation.isPending}
            />
          </div>
          {addMutation.isError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{addMutation.error.message}</span>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={addMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={addMutation.isPending}>
              {addMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Adding…
                </>
              ) : (
                "Add subscriber"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SubscribersLoading() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Card key={index} className="py-0">
            <CardContent className="space-y-3 p-4">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-7 w-12" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-9 w-full sm:w-80" />
        <Skeleton className="h-9 w-full sm:w-44" />
      </div>
      <Card className="py-0">
        <CardContent className="divide-y p-0">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="hidden h-4 w-24 sm:block" />
              <Skeleton className="hidden h-4 w-24 md:block" />
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
