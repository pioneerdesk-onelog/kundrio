import Link from "next/link";
import { KundrioLogo } from "@/components/KundrioLogo";
import { inputCls, labelCls } from "@/components/ui";
import { StateForm, Submit } from "@/components/users/StateForm";
import { findOpenReset } from "@/lib/password-reset";
import { completeResetAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Neues Passwort – Kundrio", robots: { index: false } };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await findOpenReset(token);
  return (
    <div className="mx-auto mt-16 max-w-sm px-4">
      <div className="mb-8 flex justify-center"><KundrioLogo className="h-10" /></div>
      <div className="rounded-xl border border-ink-100 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-ink-900">
        {!r ? (
          <>
            <h1 className="mb-2 font-display text-2xl">Link nicht gültig</h1>
            <p className="text-[15px] text-ink-600 dark:text-ink-200">Der Link ist abgelaufen oder wurde bereits verwendet. <Link href="/passwort-vergessen" className="underline">Neuen Link anfordern</Link></p>
          </>
        ) : (
          <>
            <h1 className="mb-1 font-display text-2xl">Neues Passwort</h1>
            <p className="mb-5 text-[15px] text-ink-600 dark:text-ink-200">Für <b>{r.user.email}</b>. Danach werden alle bestehenden Anmeldungen beendet.</p>
            <StateForm action={completeResetAction.bind(null, token)} className="space-y-4">
              <label className="block"><span className={labelCls}>Neues Passwort (mind. 12 Zeichen)</span><input name="password" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputCls} /></label>
              <label className="block"><span className={labelCls}>Passwort wiederholen</span><input name="confirm" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputCls} /></label>
              <Submit>Passwort speichern</Submit>
            </StateForm>
          </>
        )}
      </div>
    </div>
  );
}
