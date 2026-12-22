import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** http, https and mailto, the same rule the email renderer applies. */
export function urlProblem(value: string): string | null {
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? null : "Use an http, https or mailto link";
  } catch {
    return "Enter a full link, starting with https://";
  }
}

function FormDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  submitLabel: string;
  onSubmit: () => void;
  canSubmit: boolean;
  extraAction?: ReactNode;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (props.canSubmit) props.onSubmit();
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>{props.description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">{props.children}</div>
          <DialogFooter className="sm:justify-between">
            <div>{props.extraAction}</div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!props.canSubmit}>
                {props.submitLabel}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field(props: { id: string; label: string; error?: string | null; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      {props.children}
      {props.error && <p className="text-sm text-destructive">{props.error}</p>}
    </div>
  );
}

export function LinkDialog(props: {
  open: boolean;
  initialHref: string;
  onOpenChange: (open: boolean) => void;
  onSave: (href: string) => void;
  onRemove: () => void;
}) {
  const [href, setHref] = useState(props.initialHref);
  useEffect(() => setHref(props.initialHref), [props.open, props.initialHref]);
  const problem = href === "" ? null : urlProblem(href);
  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.initialHref ? "Edit link" : "Add link"}
      description="The selected text links here."
      submitLabel="Save link"
      canSubmit={href !== "" && problem === null}
      onSubmit={() => props.onSave(href)}
      extraAction={
        props.initialHref && (
          <Button type="button" variant="ghost" className="text-destructive" onClick={props.onRemove}>
            Remove link
          </Button>
        )
      }
    >
      <Field id="link-href" label="Link" error={problem}>
        <Input id="link-href" autoFocus placeholder="https://" value={href} onChange={(e) => setHref(e.target.value.trim())} />
      </Field>
    </FormDialog>
  );
}

export function ButtonDialog(props: {
  open: boolean;
  initial: { href: string; label: string } | null;
  onOpenChange: (open: boolean) => void;
  onSave: (attrs: { href: string; label: string }) => void;
}) {
  const [label, setLabel] = useState("");
  const [href, setHref] = useState("");
  useEffect(() => {
    setLabel(props.initial?.label ?? "");
    setHref(props.initial?.href ?? "");
  }, [props.open, props.initial]);
  const problem = href === "" ? null : urlProblem(href);
  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.initial ? "Edit button" : "Add button"}
      description="A button stands on its own line and links to one place."
      submitLabel={props.initial ? "Save button" : "Add button"}
      canSubmit={label.trim() !== "" && href !== "" && problem === null}
      onSubmit={() => props.onSave({ href, label: label.trim() })}
    >
      <Field id="button-label" label="Label">
        <Input id="button-label" autoFocus placeholder="Download the guide" value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field id="button-href" label="Link" error={problem}>
        <Input id="button-href" placeholder="https://" value={href} onChange={(e) => setHref(e.target.value.trim())} />
      </Field>
    </FormDialog>
  );
}

/** Alt text for a new image (shown before it is uploaded) or for one already in the email. */
export function ImageDialog(props: {
  open: boolean;
  src: string | null;
  initialAlt: string;
  isNew: boolean;
  busy: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (alt: string) => void;
}) {
  const [alt, setAlt] = useState(props.initialAlt);
  useEffect(() => setAlt(props.initialAlt), [props.open, props.initialAlt]);
  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.isNew ? "Add image" : "Image alt text"}
      description="Alt text describes the image for screen readers and for mail clients that block images."
      submitLabel={props.busy ? "Uploading…" : props.isNew ? "Upload and insert" : "Save"}
      canSubmit={alt.trim() !== "" && !props.busy}
      onSubmit={() => props.onSave(alt.trim())}
    >
      {props.src && <img src={props.src} alt="" className="max-h-56 w-full rounded-md border object-contain" />}
      <Field id="image-alt" label="Alt text" error={props.error}>
        <Input id="image-alt" autoFocus spellCheck placeholder="What the image shows" value={alt} onChange={(e) => setAlt(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
