import { BREVO_LIST_NAME, ENVIRONMENTS, type Environment } from "../shared/constants";
import type { Env } from "./env";

export interface Config {
  environment: Environment;
  publicBaseUrl: string;
  brevoApiKey: string;
  brevoListName: string;
}

function required(env: Env, name: keyof Env): string {
  const value = env[name];
  if (typeof value !== "string" || value === "") {
    throw new Error(`Missing required setting ${name}`);
  }
  return value;
}

/** Reads the worker's settings. Throws when any is missing or invalid. */
export function loadConfig(env: Env): Config {
  const environment = required(env, "ENVIRONMENT");
  if (!ENVIRONMENTS.includes(environment as Environment)) {
    throw new Error(`ENVIRONMENT must be one of ${ENVIRONMENTS.join(", ")}, got "${environment}"`);
  }
  const publicBaseUrl = required(env, "PUBLIC_BASE_URL").replace(/\/$/, "");
  return {
    environment: environment as Environment,
    publicBaseUrl,
    brevoApiKey: required(env, "BREVO_API_KEY"),
    brevoListName: BREVO_LIST_NAME[environment as Environment],
  };
}

/** Turnstile keys, needed only by the hosted worker's sign-up form. */
export function loadTurnstileKeys(env: Env): { siteKey: string; secretKey: string } {
  return { siteKey: required(env, "TURNSTILE_SITE_KEY"), secretKey: required(env, "TURNSTILE_SECRET_KEY") };
}
