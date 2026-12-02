import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { GermanValidation } from "@/components/GermanValidation";
import { headers } from "next/headers";
import { AnredeProvider } from "@/components/anrede/AnredeProvider";
import { getAnrede } from "@/lib/anrede-server";

export const metadata: Metadata = {
  title: "Kundrio",
  description: "Agentur-CRM für alle Pioneerdesk-Projekte",
};

// headers() macht jede Seite dynamisch (auch 404) – nur so bekommt sie den CSP-Nonce der Anfrage (middleware.ts, lib/csp.ts)
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await headers();
  const anrede = await getAnrede();
  return (
    <html lang="de" data-mode="system" suppressHydrationWarning>
      <body className="antialiased">
        <GermanValidation />
        <AnredeProvider value={anrede}>{children}</AnredeProvider>
      </body>
    </html>
  );
}
