// Öffentlich buchbare Terminart in einem Sub-Account anlegen oder aktualisieren (über den Namen, mehrfach aufrufbar).
// Ohne --zeiten gelten die Standard-Wochenzeiten (Mo–Do 9–17, Fr 9–15, Feiertage frei).
//   npm run booking:type -- <sub-account-slug> "<Name>" --slug <url-teil> [--dauer 30] [--puffer 10]
//     [--video jitsi|opentalk|phone|onsite|none] [--beschreibung "<Text>"] [--aus]
import { db } from "../src/lib/db";
import { VIDEO_PROVIDERS, type VideoProvider } from "../src/lib/calendar/config";

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const [wsSlug, name] = args;
  const bookingSlug = flag(args, "--slug");
  if (!wsSlug || !name || !bookingSlug) throw new Error('Aufruf: npm run booking:type -- <sub-account-slug> "<Name>" --slug <url-teil> [--dauer 30] [--video jitsi]');
  if (!/^[a-z0-9-]{2,60}$/.test(bookingSlug)) throw new Error("--slug nur a–z, 0–9 und Bindestrich.");
  const video = (flag(args, "--video") ?? "jitsi") as VideoProvider;
  if (!VIDEO_PROVIDERS.includes(video)) throw new Error(`--video muss eins von ${VIDEO_PROVIDERS.join(", ")} sein.`);
  const durationMin = Number(flag(args, "--dauer") ?? 30);
  const bufferMin = Number(flag(args, "--puffer") ?? 10);
  if (!Number.isInteger(durationMin) || durationMin < 10 || durationMin > 240) throw new Error("--dauer: 10 bis 240 Minuten.");

  const ws = await db.workspace.findUnique({ where: { slug: wsSlug }, select: { id: true, name: true } });
  if (!ws) throw new Error(`Sub-Account „${wsSlug}“ nicht gefunden.`);
  const description =
    flag(args, "--beschreibung") ??
    // Steht auch auf der öffentlichen Buchungsseite: keine Platzhalter; der Video-Link kommt mit der Bestätigungsmail
    `Im ${name} klären wir Ihre Ausgangslage und die nächsten Schritte. Den Link zum Video-Termin erhalten Sie mit der Bestätigung per E-Mail.`;
  const data = {
    titleTemplate: `${name} {{ company.name | default: "" }}`.trim(),
    description,
    durationMin,
    bufferMin,
    videoProvider: video,
    bookingEnabled: !args.includes("--aus"),
    bookingSlug,
    active: true,
  };
  const mt = await db.meetingType.upsert({
    where: { workspaceId_name: { workspaceId: ws.id, name } },
    create: { workspaceId: ws.id, name, ...data },
    update: data,
  });
  await db.auditLog.create({ data: { workspaceId: ws.id, actor: "system", action: "meeting_type.saved", target: mt.id, detail: { via: "cli", bookingSlug, bookingEnabled: data.bookingEnabled, video } } });
  console.log(`${ws.name}: „${name}“ ${data.bookingEnabled ? "buchbar" : "angelegt, Buchung aus"} unter /buchen/${wsSlug}/${bookingSlug}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
