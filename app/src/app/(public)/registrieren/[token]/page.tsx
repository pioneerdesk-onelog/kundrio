import Link from "next/link";
import { KundrioLogo } from "@/components/KundrioLogo";
import { findOpenSignup } from "@/lib/signup";
import { signupEnabled } from "@/lib/signup-rules";
import { StateForm, Submit } from "@/components/users/StateForm";
import { confirmSignupAction } from "../actions";
import { anrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Konto bestätigen – Kundrio", robots: { index: false } };

export default async function ConfirmSignupPage({ params }: { params: Promise<{ token: string }> }) {
  const t = await anrede();
  const { token } = await params;
  const s = signupEnabled() ? await findOpenSignup(token) : null;
  return (
    <div className="mx-auto mt-12 max-w-md px-4">
      <div className="mb-8 flex justify-center"><KundrioLogo className="h-10" /></div>
      <div className="rounded-xl border border-ink-100 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-ink-900">
        {!s ? (
          <>
            <h1 className="mb-2 font-display text-2xl">Link nicht gültig</h1>
            <p className="text-[15px] text-ink-600 dark:text-ink-200">Der Link ist abgelaufen oder wurde bereits verwendet. <Link href="/registrieren" className="underline">Erneut registrieren</Link> oder <Link href="/login" className="underline">anmelden</Link>.</p>
          </>
        ) : (
          <>
            <h1 className="mb-1 font-display text-2xl">Konto aktivieren</h1>
            <p className="mb-5 text-[15px] text-ink-600 dark:text-ink-200">Für <b>{s.email}</b> legen wir den Bereich <b>{s.company}</b> an. {t("Du bist dort Admin.", "Sie sind dort Admin.")}</p>
            <StateForm action={confirmSignupAction.bind(null, token)}>
              <Submit>Jetzt aktivieren</Submit>
            </StateForm>
          </>
        )}
      </div>
    </div>
  );
}
