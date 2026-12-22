import { NEWSLETTER_NAME } from "../../shared/constants";
import { brevoApi, BrevoError, type BrevoDeps } from "./client";

type Named = { id: number; name: string };

export async function ensureBrevoList(db: D1Database, deps: BrevoDeps, listName: string): Promise<number> {
  for (let offset = 0; ; offset += 50) {
    const { lists, count } = await brevoApi<{ lists: Named[]; count: number }>(
      deps,
      "GET",
      `/contacts/lists?limit=50&offset=${offset}`,
    );
    const existing = lists.find((list) => list.name === listName);
    if (existing) return existing.id;
    if (offset + lists.length >= count) break;
    if (!lists.length) throw new Error("Incomplete Brevo list response");
  }
  const { folders } = await brevoApi<{ folders: Named[] }>(deps, "GET", "/contacts/folders?limit=1&offset=0");
  const folder = folders.length
    ? folders[0]
    : await brevoApi<{ id: number }>(deps, "POST", "/contacts/folders", { name: NEWSLETTER_NAME });
  const { id } = await brevoApi<{ id: number }>(deps, "POST", "/contacts/lists", {
    name: listName,
    folderId: folder.id,
  });
  await db.prepare("UPDATE subscribers SET mirror_pending=1 WHERE status='subscribed'").run();
  return id;
}

export async function deleteContact(deps: BrevoDeps, email: string) {
  try {
    await brevoApi(deps, "DELETE", `/contacts/${encodeURIComponent(email)}`);
  } catch (error) {
    if (!(error instanceof BrevoError && error.status === 404)) throw error;
  }
}

export async function mirrorPending(db: D1Database, deps: BrevoDeps, listName: string) {
  const { results } = await db
    .prepare("SELECT email,status,transactional_opt_out FROM subscribers WHERE mirror_pending=1")
    .all<{ email: string; status: string; transactional_opt_out: number }>();
  if (!results.length) return;
  const listId = await ensureBrevoList(db, deps, listName);
  for (const { email, status, transactional_opt_out } of results) {
    if (status === "subscribed") {
      if (transactional_opt_out) {
        await db
          .prepare("UPDATE subscribers SET transactional_opt_out=0 WHERE email=? AND status='subscribed'")
          .bind(email)
          .run();
      }
      await brevoApi(deps, "POST", "/contacts", {
        email,
        listIds: [listId],
        updateEnabled: true,
        emailBlacklisted: false,
      });
    } else {
      try {
        await brevoApi(deps, "PUT", `/contacts/${encodeURIComponent(email)}`, { unlinkListIds: [listId] });
      } catch (error) {
        if (!(error instanceof BrevoError && error.status === 404)) throw error;
      }
    }
    await db.prepare("UPDATE subscribers SET mirror_pending=(status<>?) WHERE email=?").bind(status, email).run();
  }
}
