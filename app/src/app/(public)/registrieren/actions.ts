"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/client-ip";
import { rateLimitAsync } from "@/lib/ratelimit";
import { createSession } from "@/lib/auth";
import { verifyFormTimestamp } from "@/lib/trust";
import { errMessage, log } from "@/lib/log";
import { confirmSignup, requestSignup } from "@/lib/signup";
import { signupEnabled, signupSchema } from "@/lib/signup-rules";
import type { FormState } from "@/components/users/StateForm";

const SENT = "Fast geschafft: Der Bestätigungslink ist unterwegs. Bitte das Postfach prüfen (auch den Spam-Ordner).";

export async function signupAction(_prev: FormState, fd: FormData): Promise<FormState> {
  if (!signupEnabled()) return { error: "Die Registrierung ist derzeit nicht geöffnet." };
  const ip = clientIp(await headers());
  if (!(await rateLimitAsync(`signup:${ip}`, 5, 3600_000))) return { error: "Zu viele Versuche. Bitte später erneut versuchen." };
  // Bot-Schutz: Honeypot und Mindestzeit seit dem Laden der Seite – Bots bekommen dieselbe Antwort wie Menschen
  if (String(fd.get("website_url") ?? "") !== "") return { ok: SENT };
  const elapsed = verifyFormTimestamp(env.appSecret(), "signup", String(fd.get("ts") ?? ""));
  if (elapsed === null || elapsed < 2000) return { ok: SENT };

  const parsed = signupSchema.safeParse({
    name: fd.get("name"), company: fd.get("company"), email: fd.get("email"),
    password: fd.get("password"), confirm: fd.get("confirm"), terms: fd.get("terms") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await requestSignup(parsed.data);
  } catch (e) {
    log.error("signup request failed", { error: errMessage(e) });
    return { error: "Die Registrierung ist gerade nicht möglich. Bitte später erneut versuchen." };
  }
  return { ok: SENT };
}

/** Bestätigung per Knopf (POST), nicht beim Öffnen des Links: Mail-Scanner rufen Links vorab auf. */
export async function confirmSignupAction(token: string, _prev: FormState, _fd: FormData): Promise<FormState> {
  if (!signupEnabled()) return { error: "Die Registrierung ist derzeit nicht geöffnet." };
  const ip = clientIp(await headers());
  if (!(await rateLimitAsync(`signup-confirm:${ip}`, 20, 15 * 60_000))) return { error: "Zu viele Versuche. Bitte später erneut versuchen." };
  let slug: string;
  try {
    const r = await confirmSignup(token);
    await createSession(r.userId);
    slug = r.slug;
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Bestätigung fehlgeschlagen." };
  }
  redirect(`/sa/${slug}/start`);
}
