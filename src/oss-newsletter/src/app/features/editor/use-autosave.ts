import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailDocument } from "../../../shared/types";

export interface EmailFields {
  subject: string;
  previewText: string;
  body: EmailDocument;
}

export type SaveState = { kind: "saved" } | { kind: "unsaved" } | { kind: "saving" } | { kind: "error"; message: string };

const DELAY_MS = 700;

/**
 * Saves every change shortly after you stop typing. Saves run one at a time;
 * changes made during a save are saved straight after it. `flush` saves now and
 * resolves once everything is saved, and throws if the save failed.
 */
export function useAutosave(save: (fields: Partial<EmailFields>) => Promise<unknown>) {
  const [state, setState] = useState<SaveState>({ kind: "saved" });
  const pending = useRef<Partial<EmailFields>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<void> | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  const run = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    if (running.current) {
      await running.current;
      return run();
    }
    if (Object.keys(pending.current).length === 0) return;
    const fields = pending.current;
    pending.current = {};
    setState({ kind: "saving" });
    running.current = (async () => {
      try {
        await saveRef.current(fields);
        setState(Object.keys(pending.current).length > 0 ? { kind: "unsaved" } : { kind: "saved" });
      } catch (error) {
        pending.current = { ...fields, ...pending.current };
        setState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
        throw error;
      } finally {
        running.current = null;
      }
    })();
    await running.current;
    if (Object.keys(pending.current).length > 0) return run();
  }, []);

  const change = useCallback(
    (fields: Partial<EmailFields>) => {
      pending.current = { ...pending.current, ...fields };
      setState((s) => (s.kind === "saving" ? s : { kind: "unsaved" }));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => run().catch(() => {}), DELAY_MS);
    },
    [run],
  );

  // Save on leaving the editor, and warn before closing the tab with unsaved changes.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length > 0 || running.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      run().catch(() => {});
    };
  }, [run]);

  return { state, change, flush: run };
}
