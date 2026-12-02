import { test, expect, SA, db, wsId, beleg, waitFor } from "../helpers";

// (zg) ADR-029 P1 „Beiträge“: Entwurf → Freigabe (andere Person, Freigabe-Eingang) → geplant → Abbrechen.
// Es wird NIE echt veröffentlicht: Zeitpunkt liegt in der Zukunft, der Test-Kanal hat keine externe ID und keine
// gültigen Zugangsdaten (der Veröffentlichungs-Job bräche vor jedem Netzaufruf ab) – am Ende wird alles gelöscht.
const STAMP = `zg${Date.now().toString(36)}`;
const HANDLE = `e2e-${STAMP}`;

test.afterAll(async () => {
  const ws = await wsId();
  const posts = await db().socialPost.findMany({ where: { workspaceId: ws, text: { contains: STAMP } }, select: { id: true } });
  await db().job.deleteMany({ where: { type: "social.publish", OR: posts.map((p) => ({ payload: { path: ["postId"], equals: p.id } })) } }).catch(() => null);
  await db().approval.deleteMany({ where: { workspaceId: ws, kind: "social.post.publish", title: { contains: STAMP } } });
  await db().approval.deleteMany({ where: { workspaceId: ws, kind: "social.posts.publish", title: { contains: STAMP } } });
  await db().socialPost.deleteMany({ where: { workspaceId: ws, text: { contains: STAMP } } });
  await db().channelAccount.deleteMany({ where: { workspaceId: ws, handle: HANDLE } });
});

const berlinLocal = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

test("zg · Beitrag: Entwurf → Freigabe → geplant, ohne echtes Veröffentlichen; Abbrechen = wieder Entwurf", async ({ as }) => {
  const ws = await wsId();
  const account = await db().channelAccount.create({
    data: { workspaceId: ws, platform: "linkedin", handle: HANDLE, connection: "api", credentials: "e2e-keine-echten-zugangsdaten", externalId: null },
  });

  // 1) Entwurf anlegen
  const p = await as("admin");
  await p.goto(`${SA}/beitraege`);
  const form = p.locator("form", { hasText: "Als Entwurf speichern" });
  await form.locator('textarea[name="text"]').fill(`E2E-Beitrag ${STAMP} – nur Test, wird nie veröffentlicht.`);
  await form.locator(`input[name="account"][value="${account.id}"]`).check();
  const at = new Date(Date.now() + 3 * 864e5);
  await form.locator('input[name="scheduledAt"]').fill(berlinLocal(at));
  await form.getByRole("button", { name: "Als Entwurf speichern" }).click();
  const post = await waitFor(() => db().socialPost.findFirst({ where: { workspaceId: ws, text: { contains: STAMP } }, include: { targets: true } }));
  expect(post.status).toBe("draft");
  expect(post.targets.map((t) => t.accountId)).toEqual([account.id]);
  expect(Math.abs(post.scheduledAt!.getTime() - at.getTime())).toBeLessThan(120_000);

  // 2) Zur Freigabe geben
  await p.goto(`${SA}/beitraege`);
  const item = p.locator(`#p-${post.id}`);
  await item.getByRole("button", { name: "Zur Freigabe" }).click();
  await expect(item).toContainText("Zur Freigabe gegeben");
  const waiting = await waitFor(async () => {
    const x = await db().socialPost.findUnique({ where: { id: post.id } });
    return x?.status === "pending_approval" ? x : null;
  });
  const approval = await db().approval.findUniqueOrThrow({ where: { id: waiting.approvalId! } });
  expect(approval.kind).toBe("social.post.publish");
  expect(approval.status).toBe("pending");

  // 3) Andere Person stimmt im Freigabe-Eingang zu → geplant, Job zum geplanten Zeitpunkt
  const ag = await as("agentur-admin");
  await ag.goto("/freigaben");
  const card = ag.locator("section", { hasText: `E2E-Beitrag ${STAMP}` }).first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Zustimmen und ausführen" }).click();
  const scheduled = await waitFor(async () => {
    const x = await db().socialPost.findUnique({ where: { id: post.id }, include: { targets: true } });
    return x?.status === "scheduled" ? x : null;
  });
  expect(scheduled.approvedBy).toMatch(/^user:/);
  expect(scheduled.targets.every((t) => t.status === "pending" && !t.externalId && !t.permalink)).toBe(true);
  const job = await db().job.findFirstOrThrow({ where: { type: "social.publish", payload: { path: ["postId"], equals: post.id } } });
  expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 2 * 864e5);

  // 4) Abbrechen → wieder Entwurf; der Job findet dann nichts mehr zu tun
  await p.goto(`${SA}/beitraege`);
  p.once("dialog", (d) => d.accept());
  await p.locator(`#p-${post.id}`).getByRole("button", { name: "Abbrechen" }).click();
  await waitFor(async () => (await db().socialPost.findUnique({ where: { id: post.id } }))?.status === "draft");
  beleg(`Beitrag ${post.id.slice(-6)}: Entwurf → Freigabe → geplant (${berlinLocal(at)}) → abgebrochen, nichts veröffentlicht`);
});

test("zg · Serie: zwei Entwürfe mit einer Freigabe planen, erster Kommentar bei LinkedIn, je eigener Termin", async ({ as }) => {
  const ws = await wsId();
  const account = await db().channelAccount.findFirst({ where: { workspaceId: ws, handle: HANDLE } }) ??
    await db().channelAccount.create({ data: { workspaceId: ws, platform: "linkedin", handle: HANDLE, connection: "api", credentials: "e2e-keine-echten-zugangsdaten", externalId: null } });

  const p = await as("admin");
  const at = [new Date(Date.now() + 4 * 864e5), new Date(Date.now() + 6 * 864e5)];
  for (const [i, when] of at.entries()) {
    await p.goto(`${SA}/beitraege`);
    const form = p.locator("form", { hasText: "Als Entwurf speichern" });
    await form.locator('input[name="title"]').fill(`Serie ${STAMP} ${i + 1}`);
    await form.locator('textarea[name="text"]').fill(`E2E-Serie ${STAMP} ${i + 1} – nur Test, wird nie veröffentlicht.`);
    await form.locator('textarea[name="firstComment"]').fill(`Ganzes Video: https://example.com/${STAMP}/${i + 1}`);
    await form.locator(`input[name="account"][value="${account.id}"]`).check();
    await form.locator('input[name="scheduledAt"]').fill(berlinLocal(when));
    await form.getByRole("button", { name: "Als Entwurf speichern" }).click();
    await expect(p.getByRole("status")).toContainText("Entwurf gespeichert");
  }
  const drafts = await db().socialPost.findMany({ where: { workspaceId: ws, title: { startsWith: `Serie ${STAMP}` } }, orderBy: { title: "asc" } });
  expect(drafts.map((d) => [d.status, d.firstComment])).toEqual([
    ["draft", `Ganzes Video: https://example.com/${STAMP}/1`],
    ["draft", `Ganzes Video: https://example.com/${STAMP}/2`],
  ]);
  await expect(p.locator(`#p-${drafts[0].id}`)).toContainText("Erster Kommentar: Ganzes Video");

  // Gemeinsam zur Freigabe (nur die beiden eigenen Entwürfe wählen)
  const series = p.locator("form", { hasText: "Gewählte Entwürfe gemeinsam zur Freigabe" });
  for (const d of drafts) await series.locator(`input[name="postId"][value="${d.id}"]`).check();
  await series.locator('input[name="label"]').fill(`Serie ${STAMP}`);
  await series.getByRole("button", { name: "Gewählte Entwürfe gemeinsam zur Freigabe" }).click();
  await expect(p.getByRole("status")).toContainText("2 Beiträge gemeinsam zur Freigabe gegeben");
  await expect(p.locator(`#p-${drafts[0].id}`).getByRole("link", { name: "im Freigabe-Eingang entscheiden" })).toHaveAttribute("href", /\/freigaben\?id=/);
  const waiting = await db().socialPost.findMany({ where: { id: { in: drafts.map((d) => d.id) } } });
  expect(new Set(waiting.map((w) => w.approvalId)).size).toBe(1);
  expect(waiting.every((w) => w.status === "pending_approval")).toBe(true);
  const approval = await db().approval.findUniqueOrThrow({ where: { id: waiting[0].approvalId! } });
  expect(approval).toMatchObject({ kind: "social.posts.publish", status: "pending", title: `2 Beiträge veröffentlichen: Serie ${STAMP}` });

  // Eine Zustimmung im Freigabe-Eingang → beide geplant, je eigener Job-Termin
  const ag = await as("agentur-admin");
  await ag.goto("/freigaben");
  const card = ag.locator("section", { hasText: `2 Beiträge veröffentlichen: Serie ${STAMP}` }).first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Zustimmen und ausführen" }).click();
  await waitFor(async () => (await db().socialPost.count({ where: { id: { in: drafts.map((d) => d.id) }, status: "scheduled" } })) === 2);
  for (const [i, d] of drafts.entries()) {
    const job = await db().job.findFirstOrThrow({ where: { type: "social.publish", payload: { path: ["postId"], equals: d.id } } });
    expect(Math.abs(job.runAt.getTime() - at[i].getTime())).toBeLessThan(120_000);
  }

  // Aufräumen über die Oberfläche: beide abbrechen → Entwurf, nichts veröffentlicht
  for (const d of drafts) {
    await p.goto(`${SA}/beitraege`);
    p.once("dialog", (x) => x.accept());
    await p.locator(`#p-${d.id}`).getByRole("button", { name: "Abbrechen" }).click();
    await waitFor(async () => (await db().socialPost.findUnique({ where: { id: d.id } }))?.status === "draft");
  }
  beleg(`Serie: 2 Beiträge, 1 Freigabe, Termine ${at.map(berlinLocal).join(" / ")}, erster Kommentar gespeichert, nichts veröffentlicht`);
});
