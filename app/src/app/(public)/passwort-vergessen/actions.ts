"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { clientIp } from "@/lib/client-ip";
import { rateLimitAsync } from "@/lib/ratelimit";
import { hashPassword } from "@/lib/password";
import { demoGuest } from "@/lib/demo";
import { errMessage, log } from "@/lib/log";
import { completePasswordReset, requestPasswordReset } from "@/lib/password-reset";
import type { FormState } from "@/components/users/StateForm";

const SENT = "Wenn zu dieser Adresse ein Konto besteht, ist ein Link unterwegs. Bitte das Postfach prüfen (auch den Spam-Ordner). Der Link ist eine Stunde gültig.";

export async function requestResetAction(_prev: FormState, fd: FormData): Promise<FormState> {
  if (demoGuest()) return { error: "In der Demo gibt es kein Zurücksetzen. Zugang: guest / lassmichrein." };
  const ip = clientIp(await headers());
  if (!(await rateLimitAsync(`pwreset:${ip}`, 5, 15 * 60_000))) return { error: "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen." };
  const email = z.string().trim().toLowerCase().email().max(200).safeParse(fd.get("email"));
  if (!email.success) return { error: "Bitte eine gültige E-Mail-Adresse angeben." };
  try {
    await requestPasswordReset(email.data);
  } catch (e) {
    // Nach außen gleiche Antwort; Fehler nur ins Protokoll (z. B. Versand gestört)
    log.error("password reset request failed", { error: errMessage(e) });
  }
  return { ok: SENT };
}

export async function completeResetAction(token: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const ip = clientIp(await headers());
  if (!(await rateLimitAsync(`pwreset-set:${ip}`, 10, 15 * 60_000))) return { error: "Zu viele Versuche. Bitte später erneut versuchen." };
  const parsed = z
    .object({ password: z.string().min(12, "Das Passwort braucht mindestens 12 Zeichen.").max(200), confirm: z.string() })
    .refine((d) => d.password === d.confirm, { message: "Die Passwörter stimmen nicht überein.", path: ["confirm"] })
    .safeParse({ password: fd.get("password"), confirm: fd.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await completePasswordReset(token, await hashPassword(parsed.data.password));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Zurücksetzen fehlgeschlagen." };
  }
  redirect("/login?reset=1");
}
