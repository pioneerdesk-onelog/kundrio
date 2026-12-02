import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { signFormTimestamp } from "@/lib/trust";
import { LEGAL_URLS, signupEnabled } from "@/lib/signup-rules";
import { KundrioLogo } from "@/components/KundrioLogo";
import { inputCls, labelCls } from "@/components/ui";
import { StateForm, Submit } from "@/components/users/StateForm";
import { signupAction } from "./actions";
import { anrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Konto anlegen – Kundrio", robots: { index: false } };

export default async function SignupPage() {
  const t = await anrede();
  if (await getCurrentUser()) redirect("/");
  return (
    <div className="mx-auto mt-12 max-w-md px-4">
      <div className="mb-8 flex justify-center"><KundrioLogo className="h-10" /></div>
      <div className="rounded-xl border border-ink-100 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-ink-900">
        <h1 className="mb-1 font-display text-2xl">Konto anlegen</h1>
        {!signupEnabled() ? (
          <p className="text-[15px] text-ink-600 dark:text-ink-200">Die Registrierung ist derzeit noch nicht geöffnet. Bei Fragen: <a className="underline" href="mailto:info@kundrio.de">info@kundrio.de</a></p>
        ) : (
          <>
            <p className="mb-5 text-[15px] text-ink-600 dark:text-ink-200">{t("Dein eigener Bereich in Kundrio, sofort nutzbar. E-Mails an deine Kontakte gehen raus, sobald deine Absender-Domain eingerichtet und freigegeben ist.", "Ihr eigener Bereich in Kundrio, sofort nutzbar. E-Mails an Ihre Kontakte gehen raus, sobald Ihre Absender-Domain eingerichtet und freigegeben ist.")}</p>
            <StateForm action={signupAction} className="space-y-4">
              <label className="block"><span className={labelCls}>{t("Dein Name", "Ihr Name")}</span><input name="name" required maxLength={120} autoComplete="name" className={inputCls} /></label>
              <label className="block"><span className={labelCls}>Firma</span><input name="company" required maxLength={120} autoComplete="organization" className={inputCls} /></label>
              <label className="block"><span className={labelCls}>E-Mail</span><input name="email" type="email" required maxLength={200} autoComplete="email" className={inputCls} /></label>
              <label className="block"><span className={labelCls}>Passwort (mind. 12 Zeichen)</span><input name="password" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputCls} /></label>
              <label className="block"><span className={labelCls}>Passwort wiederholen</span><input name="confirm" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputCls} /></label>
              {/* Bot-Falle: für Menschen unsichtbar */}
              <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label>Website<input name="website_url" tabIndex={-1} autoComplete="off" /></label>
              </div>
              <input type="hidden" name="ts" value={signFormTimestamp(env.appSecret(), "signup")} />
              <label className="flex items-start gap-2 text-sm">
                <input name="terms" type="checkbox" required className="mt-1" />
                <span>Ich registriere mich für ein Unternehmen (nicht als Verbraucher), akzeptiere die <a href={LEGAL_URLS.agb} target="_blank" rel="noopener" className="underline">AGB</a> und den <a href={LEGAL_URLS.avv} target="_blank" rel="noopener" className="underline">Auftragsverarbeitungsvertrag</a> und habe die <a href={LEGAL_URLS.datenschutz} target="_blank" rel="noopener" className="underline">Datenschutzhinweise</a> gelesen.</span>
              </label>
              <Submit>Konto anlegen</Submit>
            </StateForm>
          </>
        )}
        <p className="mt-5 text-sm text-ink-600 dark:text-ink-200">Schon ein Konto? <Link href="/login" className="underline">Anmelden</Link></p>
      </div>
    </div>
  );
}
