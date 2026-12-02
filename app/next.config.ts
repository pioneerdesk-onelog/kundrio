import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Lockfiles außerhalb des Projekts ignorieren
  outputFileTracingRoot: path.join(__dirname),
  // Eigenständiger Server für das Container-Image (Dockerfile)
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // Interner Bereich darf nicht eingebettet werden
        source: "/((?!f/|p/|buchen/|api/a/|api/agent/).*)",
        headers: [{ key: "X-Frame-Options", value: "DENY" }],
      },
      {
        // API-Pfade laufen nicht durch die Middleware (keine Nonce-CSP). Sie liefern JSON, Text, Skript oder Pixel,
        // nie HTML zum Anzeigen → strikte CSP, damit auch die 404-Seite unter /api/… keine Skripte ausführt (HawkScan 10038).
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }],
      },
      {
        // Buchungsseiten sind einbettbar, Verwaltungs- und Einwilligungslinks nicht
        source: "/buchen/(termin|einwilligung)/:path*",
        headers: [{ key: "X-Frame-Options", value: "DENY" }],
      },
    ];
  },
};

export default nextConfig;
