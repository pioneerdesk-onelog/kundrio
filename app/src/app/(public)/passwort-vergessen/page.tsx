import Link from "next/link";
import { KundrioLogo } from "@/components/KundrioLogo";
import { inputCls, labelCls } from "@/components/ui";
import { StateForm, Submit } from "@/components/users/StateForm";
import { requestResetAction } from "./actions";
import { anrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Passwort vergessen – Kundrio", robots: { index: false } };

export default async function ForgotPasswordPage() {
  const t = await anrede();
  return (
    <div className="mx-auto mt-16 max-w-sm px-4">
      <div className="mb-8 flex justify-center"><KundrioLogo className="h-10" /></div>
      <div className="rounded-xl border border-ink-100 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-ink-900">
        <h1 className="mb-1 font-display text-2xl">Passwort vergessen</h1>
        <p className="mb-5 text-[15px] text-ink-600 dark:text-ink-200">{t("Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst.", "Wir schicken Ihnen einen Link, mit dem Sie ein neues Passwort festlegen.")}</p>
        <StateForm action={requestResetAction} className="space-y-4">
          <label className="block"><span className={labelCls}>E-Mail</span><input name="email" type="email" required maxLength={200} autoComplete="email" className={inputCls} /></label>
          <Submit>Link anfordern</Submit>
        </StateForm>
        <p className="mt-5 text-sm text-ink-600 dark:text-ink-200"><Link href="/login" className="underline">Zurück zur Anmeldung</Link></p>
      </div>
    </div>
  );
}
