import type { BrevoStatus } from "../../shared/api";
import { SENDER } from "../../shared/constants";
import { brevoApi, BrevoError, type BrevoDeps } from "./client";
import { ensureBrevoList } from "./lists";

export async function getBrevoStatus(db: D1Database, deps: BrevoDeps, listName: string): Promise<BrevoStatus> {
  const status: BrevoStatus = {
    apiKey: "invalid",
    sendingDomainAuthenticated: false,
    senderVerified: false,
    listId: null,
    problems: [],
  };
  try {
    await brevoApi(deps, "GET", "/account");
    status.apiKey = "valid";
  } catch (error) {
    if (!(error instanceof BrevoError && error.status === 401)) throw error;
    status.problems.push("Invalid Brevo API key.");
    return status;
  }
  const domain = SENDER.email.split("@")[1];
  try {
    const result = await brevoApi<{ authenticated: boolean }>(deps, "GET", `/senders/domains/${domain}`);
    status.sendingDomainAuthenticated = result.authenticated;
  } catch (error) {
    if (!(error instanceof BrevoError && error.status === 404)) throw error;
  }
  if (!status.sendingDomainAuthenticated) status.problems.push(`Authenticate ${domain} in Brevo.`);
  const { senders } = await brevoApi<{ senders: { email: string; active: boolean }[] }>(deps, "GET", "/senders");
  status.senderVerified = senders.some((s) => s.email === SENDER.email && s.active);
  if (!status.senderVerified) status.problems.push(`Verify ${SENDER.email} in Brevo.`);
  try {
    status.listId = await ensureBrevoList(db, deps, listName);
  } catch (error) {
    if (!(error instanceof BrevoError)) throw error;
    status.problems.push(error.message);
  }
  return status;
}
