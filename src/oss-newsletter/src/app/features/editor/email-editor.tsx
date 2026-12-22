import { NodeSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import {
  Bold,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MousePointerClick,
  Quote,
  Redo2,
  Undo2,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import type { ImageUpload } from "../../../shared/api";
import type { EmailDocument } from "../../../shared/types";
import { ButtonDialog, ImageDialog, LinkDialog } from "./dialogs";
import { extensions } from "./extensions";
import type { EmailFields } from "./use-autosave";
import "./editor.css";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif"];

type ImageState =
  | { kind: "closed" }
  | { kind: "new"; file: File; previewUrl: string; pos: number | null; busy: boolean; error: string | null }
  | { kind: "edit"; pos: number; alt: string; src: string };

async function uploadImage(file: File): Promise<ImageUpload> {
  const form = new FormData();
  form.append("file", file);
  return api<ImageUpload>("/images", { method: "POST", body: form });
}

/**
 * The writing surface: subject, preview text and body. Every change goes to
 * `onChange`; the caller saves it. Read-only when `editable` is false.
 */
export function EmailEditor(props: {
  initial: EmailFields;
  editable: boolean;
  onChange: (fields: Partial<EmailFields>) => void;
  onError: (message: string) => void;
}) {
  const [subject, setSubject] = useState(props.initial.subject);
  const [previewText, setPreviewText] = useState(props.initial.previewText);
  const [linkOpen, setLinkOpen] = useState(false);
  const [buttonDialog, setButtonDialog] = useState<{
    open: boolean;
    editPos: number | null;
    initial: { href: string; label: string } | null;
  }>({ open: false, editPos: null, initial: null });
  const [image, setImage] = useState<ImageState>({ kind: "closed" });
  const fileInput = useRef<HTMLInputElement>(null);

  const startImage = (files: FileList | File[], pos: number | null): boolean => {
    const list = [...files];
    if (list.length === 0) return false;
    const file = list.find((f) => IMAGE_TYPES.includes(f.type));
    if (!file) {
      props.onError("Images must be JPEG, PNG or GIF.");
      return true;
    }
    setImage({ kind: "new", file, previewUrl: URL.createObjectURL(file), pos, busy: false, error: null });
    return true;
  };

  const editor = useEditor({
    extensions,
    content: props.initial.body as JSONContent,
    editable: props.editable,
    editorProps: {
      attributes: { class: "email-prose", spellcheck: "true" },
      // Links and buttons are edited here, never followed.
      handleDOMEvents: {
        click: (_view, event) => {
          if ((event.target as HTMLElement).closest("a")) event.preventDefault();
          return false;
        },
      },
      handlePaste: (_view, event) => startImage(event.clipboardData?.files ?? [], null),
      handleDrop: (view: EditorView, event: DragEvent, _slice, moved) => {
        if (moved || !event.dataTransfer?.files.length) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
        return startImage(event.dataTransfer.files, pos);
      },
      handleDoubleClickOn: (_view, pos, node) => {
        if (node.type.name === "button") {
          setButtonDialog({ open: true, editPos: pos, initial: { href: node.attrs.href, label: node.attrs.label } });
          return true;
        }
        if (node.type.name === "image") {
          setImage({ kind: "edit", pos, alt: node.attrs.alt ?? "", src: node.attrs.src });
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => props.onChange({ body: editor.getJSON() as EmailDocument }),
  });

  const insertImage = async (alt: string) => {
    if (image.kind !== "new" || !editor) return;
    setImage({ ...image, busy: true, error: null });
    try {
      const uploaded = await uploadImage(image.file);
      const node = { type: "image", attrs: { src: uploaded.url, alt, width: uploaded.width, height: uploaded.height } };
      const chain = editor.chain().focus();
      (image.pos === null ? chain.insertContent(node) : chain.insertContentAt(image.pos, node)).run();
      URL.revokeObjectURL(image.previewUrl);
      setImage({ kind: "closed" });
    } catch (error) {
      setImage({ ...image, busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  const fieldClass =
    "w-full border-0 bg-transparent p-0 outline-none placeholder:text-muted-foreground/60 focus-visible:ring-0 disabled:cursor-default";

  return (
    <div className="email-editor mx-auto w-full max-w-3xl">
      <div className="space-y-3 pb-6">
        <input
          aria-label="Subject"
          className={`${fieldClass} text-3xl font-semibold tracking-tight`}
          placeholder="Subject"
          spellCheck
          disabled={!props.editable}
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            props.onChange({ subject: e.target.value });
          }}
        />
        <input
          aria-label="Preview text"
          className={`${fieldClass} text-base text-muted-foreground`}
          placeholder="Preview text, shown in the inbox after the subject"
          spellCheck
          disabled={!props.editable}
          value={previewText}
          onChange={(e) => {
            setPreviewText(e.target.value);
            props.onChange({ previewText: e.target.value });
          }}
        />
      </div>

      {editor && props.editable && (
        <Toolbar
          editor={editor}
          onLink={() => setLinkOpen(true)}
          onButton={() => setButtonDialog({ open: true, editPos: null, initial: null })}
          onImage={() => fileInput.current?.click()}
          onEditSelected={(pos, type) => {
            const node = editor.state.doc.nodeAt(pos)!;
            if (type === "button") {
              setButtonDialog({ open: true, editPos: pos, initial: { href: node.attrs.href, label: node.attrs.label } });
            }
            else setImage({ kind: "edit", pos, alt: node.attrs.alt ?? "", src: node.attrs.src });
          }}
        />
      )}
      {!props.editable && <Separator />}

      <EditorContent editor={editor} className="pt-8 pb-24" />

      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) startImage(e.target.files, null);
          e.target.value = "";
        }}
      />

      {editor && (
        <>
          <LinkDialog
            open={linkOpen}
            initialHref={editor.getAttributes("link").href ?? ""}
            onOpenChange={setLinkOpen}
            onSave={(href) => {
              editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
              setLinkOpen(false);
            }}
            onRemove={() => {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
              setLinkOpen(false);
            }}
          />
          <ButtonDialog
            open={buttonDialog.open}
            initial={buttonDialog.initial}
            onOpenChange={(open) => setButtonDialog((s) => ({ ...s, open }))}
            onSave={(attrs) => {
              if (buttonDialog.editPos === null) editor.chain().focus().setEmailButton(attrs).run();
              else
                editor
                  .chain()
                  .focus()
                  .command(({ tr }) => {
                    tr.setNodeMarkup(buttonDialog.editPos!, undefined, attrs);
                    return true;
                  })
                  .run();
              setButtonDialog({ open: false, editPos: null, initial: null });
            }}
          />
          <ImageDialog
            open={image.kind !== "closed"}
            src={image.kind === "new" ? image.previewUrl : image.kind === "edit" ? image.src : null}
            initialAlt={image.kind === "edit" ? image.alt : ""}
            isNew={image.kind === "new"}
            busy={image.kind === "new" && image.busy}
            error={image.kind === "new" ? image.error : null}
            onOpenChange={(open) => {
              if (open) return;
              if (image.kind === "new") URL.revokeObjectURL(image.previewUrl);
              setImage({ kind: "closed" });
            }}
            onSave={(alt) => {
              if (image.kind === "new") {
                void insertImage(alt);
              } else if (image.kind === "edit") {
                const node = editor.state.doc.nodeAt(image.pos)!;
                editor
                  .chain()
                  .focus()
                  .command(({ tr }) => {
                    tr.setNodeMarkup(image.pos, undefined, { ...node.attrs, alt });
                    return true;
                  })
                  .run();
                setImage({ kind: "closed" });
              }
            }}
          />
        </>
      )}
    </div>
  );
}

function ToolButton(props: { label: string; shortcut?: string; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={props.label}
          aria-pressed={props.active}
          disabled={props.disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={props.onClick}
          className={props.active ? "bg-accent text-accent-foreground" : "text-muted-foreground"}
        >
          {props.children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {props.label}
        {props.shortcut && <span className="ml-2 opacity-60">{props.shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

function Toolbar(props: {
  editor: Editor;
  onLink: () => void;
  onButton: () => void;
  onImage: () => void;
  onEditSelected: (pos: number, type: "button" | "image") => void;
}) {
  const { editor } = props;
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const sel = e.state.selection;
      const selectedNode = sel instanceof NodeSelection ? sel.node.type.name : null;
      return {
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        h2: e.isActive("heading", { level: 2 }),
        h3: e.isActive("heading", { level: 3 }),
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        link: e.isActive("link"),
        bullet: e.isActive("bulletList"),
        ordered: e.isActive("orderedList"),
        quote: e.isActive("blockquote"),
        selected: selectedNode === "button" || selectedNode === "image" ? { type: selectedNode, pos: sel.from } : null,
        hasTextSelection: !sel.empty && !(sel instanceof NodeSelection),
      };
    },
  });
  const chain = () => editor.chain().focus();
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl+";
  const group = <Separator orientation="vertical" className="mx-1 h-5!" />;

  return (
    <TooltipProvider delayDuration={300}>
      <div className="sticky top-14 z-10 -mx-2 flex flex-wrap items-center gap-0.5 border-y bg-background/95 px-2 py-1.5 backdrop-blur">
        <ToolButton label="Undo" shortcut={`${mod}Z`} disabled={!s.canUndo} onClick={() => chain().undo().run()}>
          <Undo2 />
        </ToolButton>
        <ToolButton label="Redo" shortcut={`${mod}⇧Z`} disabled={!s.canRedo} onClick={() => chain().redo().run()}>
          <Redo2 />
        </ToolButton>
        {group}
        <ToolButton label="Heading" active={s.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
          <Heading2 />
        </ToolButton>
        <ToolButton label="Subheading" active={s.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
          <Heading3 />
        </ToolButton>
        {group}
        <ToolButton label="Bold" shortcut={`${mod}B`} active={s.bold} onClick={() => chain().toggleBold().run()}>
          <Bold />
        </ToolButton>
        <ToolButton label="Italic" shortcut={`${mod}I`} active={s.italic} onClick={() => chain().toggleItalic().run()}>
          <Italic />
        </ToolButton>
        <ToolButton label="Link" active={s.link} disabled={!s.link && !s.hasTextSelection} onClick={props.onLink}>
          <Link2 />
        </ToolButton>
        {group}
        <ToolButton label="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
          <List />
        </ToolButton>
        <ToolButton label="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
          <ListOrdered />
        </ToolButton>
        <ToolButton label="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()}>
          <Quote />
        </ToolButton>
        <ToolButton label="Divider" onClick={() => chain().setHorizontalRule().run()}>
          <Minus />
        </ToolButton>
        {group}
        <ToolButton label="Button" onClick={props.onButton}>
          <MousePointerClick />
        </ToolButton>
        <ToolButton label="Image (or drop or paste one)" onClick={props.onImage}>
          <ImagePlus />
        </ToolButton>
        {s.selected && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="ml-auto"
            onClick={() => props.onEditSelected(s.selected!.pos, s.selected!.type as "button" | "image")}
          >
            {s.selected.type === "button" ? "Edit button" : "Edit alt text"}
          </Button>
        )}
      </div>
    </TooltipProvider>
  );
}
