/**
 * The editor's node set. It matches the email renderer (src/server/email/document.ts)
 * exactly: anything the renderer refuses is left out here, including pasted HTML.
 */
import { mergeAttributes, Node } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { IMAGE_BASE_URL } from "../../../shared/constants";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    emailButton: {
      setEmailButton: (attrs: { href: string; label: string }) => ReturnType;
    };
  }
}

/** A call-to-action button: a label and a link, rendered as a filled button in the email. */
export const EmailButton = Node.create({
  name: "button",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      href: { default: null, parseHTML: (el) => el.getAttribute("href") },
      label: { default: null, parseHTML: (el) => el.textContent },
    };
  },
  parseHTML() {
    return [{ tag: "a[data-email-button]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      { class: "email-button-block" },
      ["a", mergeAttributes(HTMLAttributes, { "data-email-button": "", class: "email-button" }), node.attrs.label],
    ];
  },
  addCommands() {
    return {
      setEmailButton:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
});

/** Uploaded images only, with their alt text and pixel size. */
export const EmailImage = Image.extend({
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      width: { default: null, parseHTML: (el) => Number(el.getAttribute("width")) || null },
      height: { default: null, parseHTML: (el) => Number(el.getAttribute("height")) || null },
    };
  },
  parseHTML() {
    return [{ tag: `img[src^="${IMAGE_BASE_URL}/"][alt][width][height]` }];
  },
}).configure({ inline: false, allowBase64: false });

export const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
      protocols: ["http", "https", "mailto"],
      HTMLAttributes: { rel: null, target: null },
    },
  }),
  EmailImage,
  EmailButton,
  Placeholder.configure({ placeholder: "Write your email…" }),
];
