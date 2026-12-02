import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { KundrioLogo } from "@/components/KundrioLogo";
import { LoginForm } from "./LoginForm";
import { demoGuest } from "@/lib/demo";
import Link from "next/link";
import { signupEnabled } from "@/lib/signup-rules";
import { anrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const t = await anrede();
  if (await getCurrentUser()) redirect("/");
  const { next, reset } = await searchParams;
  const demo = !!demoGuest();
  return (
    <div className="mx-auto mt-16 max-w-sm">
      <div className="mb-8 flex justify-center"><KundrioLogo className="h-10" /></div>
      <div className="rounded-xl border border-ink-100 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-ink-900">
        <h1 className="mb-4 font-display text-2xl">Anmelden</h1>
        {reset === "1" && <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{t("Dein Passwort ist geändert. Bitte melde dich mit dem neuen Passwort an.", "Ihr Passwort ist geändert. Bitte melden Sie sich mit dem neuen Passwort an.")}</p>}
        <LoginForm next={next ?? "/"} demo={demo} />
        {!demo && <p className="mt-4 text-sm"><Link href="/passwort-vergessen" className="text-ink-600 underline dark:text-ink-200">Passwort vergessen?</Link></p>}
      </div>
      {signupEnabled() && <p className="mt-4 text-center text-sm text-ink-600 dark:text-ink-200">Noch kein Konto? <Link href="/registrieren" className="underline">Konto anlegen</Link></p>}
    </div>
  );
}
