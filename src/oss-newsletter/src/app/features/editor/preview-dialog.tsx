import { Monitor, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiRequestError } from "@/lib/api";
import type { PreviewRequest } from "../../../shared/api";

const WIDTHS = { desktop: 800, phone: 375 } as const;

async function fetchPreview(request: PreviewRequest): Promise<string> {
  const response = await fetch("/api/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }));
    throw new ApiRequestError(response.status, body.error);
  }
  return response.text();
}

/** The exact HTML recipients get, footer included, at desktop and phone widths. */
export function PreviewDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; request: PreviewRequest }) {
  const [width, setWidth] = useState<keyof typeof WIDTHS>("desktop");
  const [result, setResult] = useState<{ html: string } | { error: string } | null>(null);

  useEffect(() => {
    if (!props.open) return;
    setResult(null);
    fetchPreview(props.request).then(
      (html) => setResult({ html }),
      (error: Error) => setResult({ error: error.message }),
    );
    // Rendered once per opening, from the content as it is at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="flex h-[92vh] max-w-[min(1100px,calc(100%-2rem))] flex-col gap-0 p-0 sm:max-w-[min(1100px,calc(100%-2rem))]">
        <DialogHeader className="flex-row items-center justify-between gap-4 border-b px-5 py-3 pr-14">
          <div className="min-w-0 text-left">
            <DialogTitle className="truncate">{props.request.subject || "No subject"}</DialogTitle>
            <DialogDescription className="truncate">
              {props.request.previewText || "No preview text"}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 rounded-md bg-muted p-[3px]">
            {(["desktop", "phone"] as const).map((w) => (
              <Button
                key={w}
                size="sm"
                variant="ghost"
                className={width === w ? "bg-background shadow-sm" : "text-muted-foreground"}
                onClick={() => setWidth(w)}
              >
                {w === "desktop" ? <Monitor /> : <Smartphone />}
                {w === "desktop" ? "Desktop" : "Phone"}
              </Button>
            ))}
          </div>
        </DialogHeader>
        <div className="flex flex-1 justify-center overflow-auto bg-muted/40 p-6">
          {result === null && <Skeleton className="h-full" style={{ width: WIDTHS[width] }} />}
          {result && "error" in result && (
            <div className="self-center max-w-md text-center">
              <p className="font-medium">The preview could not be rendered</p>
              <p className="mt-1 text-sm text-muted-foreground">{result.error}</p>
            </div>
          )}
          {result && "html" in result && (
            <iframe
              title="Email preview"
              srcDoc={result.html}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              className="h-full shrink-0 rounded-md border bg-[#0B0F14] shadow-lg transition-[width] duration-200"
              style={{ width: WIDTHS[width] }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
