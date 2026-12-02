// Veröffentlichen bei Instagram und Facebook-Seiten (ADR-029, P1). Graph API v27, Seiten-Token je Konto.
// Quellen (geprüft 20.11.2026): developers.facebook.com/docs/instagram-platform/content-publishing,
// …/instagram-graph-api/reference/ig-user/media, …/video-api/guides/reels-publishing, …/pages-api/posts.
import { fetchJson } from "../channels/http";
import { accountToken, metaGraphUrl, metaGraphVersion } from "../channels/meta";
import { TransientChannelError } from "../channels/types";
import type { PublishInput, PublishResult } from "./publish-types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wartezeiten für die Container-Verarbeitung (Tests setzen sie herunter). */
export const META_POLL = { intervalMs: 5_000, maxTries: 60 };

function post(path: string, token: string, params: Record<string, string>) {
  return fetchJson<{ id?: string; uri?: string; video_id?: string; upload_url?: string; success?: boolean; post_id?: string }>(metaGraphUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, access_token: token }),
    secrets: [token],
  });
}
const get = <T>(path: string, token: string, params: Record<string, string> = {}) =>
  fetchJson<T>(metaGraphUrl(`${path}?${new URLSearchParams({ ...params, access_token: token })}`), { secrets: [token] });

/** Byte-Upload an rupload.facebook.com (Resumable Upload, ein Stück). */
async function rupload(uploadUrl: string, token: string, bytes: Buffer) {
  const r = await fetchJson<{ success?: boolean; debug_info?: { message?: string } }>(uploadUrl, {
    method: "POST",
    headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(bytes.length), "Content-Type": "application/octet-stream" },
    body: new Uint8Array(bytes),
    secrets: [token],
    timeoutMs: 300_000,
  });
  if (r.success === false) throw new Error(`Upload zu Meta fehlgeschlagen: ${r.debug_info?.message ?? "unbekannt"}`);
}

/** Wartet, bis ein IG-Container fertig ist (FINISHED), wirft bei ERROR/EXPIRED. */
export async function waitForContainer(containerId: string, token: string) {
  for (let i = 0; i < META_POLL.maxTries; i++) {
    const s = await get<{ status_code?: string; status?: string }>(`/${containerId}`, token, { fields: "status_code,status" });
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram konnte das Medium nicht verarbeiten (${s.status_code}${s.status ? `: ${s.status}` : ""}).`);
    await sleep(META_POLL.intervalMs);
  }
  throw new TransientChannelError("Instagram verarbeitet das Medium noch – neuer Versuch später.");
}

async function igLimitOk(igId: string, token: string) {
  try {
    const r = await get<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(`/${igId}/content_publishing_limit`, token, { fields: "quota_usage,config" });
    const d = r.data?.[0];
    if (d?.config?.quota_total != null && (d.quota_usage ?? 0) >= d.config.quota_total) {
      throw new TransientChannelError(`Instagram-Tageslimit erreicht (${d.quota_usage}/${d.config.quota_total} in 24 h) – neuer Versuch später.`);
    }
  } catch (e) {
    if (e instanceof TransientChannelError) throw e;
    // Abfrage optional: Meta lehnt den Post sonst selbst ab
  }
}

export async function publishInstagram(i: PublishInput): Promise<PublishResult> {
  const token = accountToken(i.creds, i.externalId);
  const ai: Record<string, string> = i.aiGenerated ? { is_ai_generated: "true" } : {};
  let container = i.stagingId;
  if (!container) {
    await igLimitOk(i.externalId, token);
    if (i.format === "feed") {
      container = (await post(`/${i.externalId}/media`, token, { image_url: i.media[0].publicUrl(), caption: i.text, ...ai })).id ?? null;
    } else if (i.format === "carousel") {
      const children: string[] = [];
      for (const m of i.media) {
        const c = await post(`/${i.externalId}/media`, token, { image_url: m.publicUrl(), is_carousel_item: "true" });
        if (!c.id) throw new Error("Instagram lieferte keine ID für ein Karussell-Bild.");
        children.push(c.id);
      }
      container = (await post(`/${i.externalId}/media`, token, { media_type: "CAROUSEL", children: children.join(","), caption: i.text, ...ai })).id ?? null;
    } else if (i.format === "reel") {
      const c = await post(`/${i.externalId}/media`, token, { media_type: "REELS", upload_type: "resumable", caption: i.text, share_to_feed: "true", ...ai });
      if (!c.id) throw new Error("Instagram lieferte keinen Container für das Reel.");
      const uploadUrl = c.uri ?? `https://rupload.facebook.com/ig-api-upload/${metaGraphVersion()}/${c.id}`;
      await rupload(uploadUrl, token, await i.media[0].bytes());
      container = c.id;
    } else {
      throw new Error(`Format ${i.format} ist bei Instagram nicht möglich.`);
    }
    if (!container) throw new Error("Instagram lieferte keinen Container.");
    await i.saveStaging(container);
  }
  await waitForContainer(container, token);
  const published = await post(`/${i.externalId}/media_publish`, token, { creation_id: container });
  if (!published.id) throw new Error("Instagram hat den Beitrag nicht veröffentlicht.");
  let permalink: string | null = null;
  try {
    permalink = (await get<{ permalink?: string }>(`/${published.id}`, token, { fields: "permalink" })).permalink ?? null;
  } catch {
    permalink = null;
  }
  return { externalId: published.id, permalink };
}

export async function publishFacebook(i: PublishInput): Promise<PublishResult> {
  const token = accountToken(i.creds, i.externalId);
  let id: string | null = null;
  if (i.format === "reel") {
    let videoId = i.stagingId;
    if (!videoId) {
      const start = await post(`/${i.externalId}/video_reels`, token, { upload_phase: "start" });
      if (!start.video_id) throw new Error("Facebook lieferte keine Video-ID für das Reel.");
      await rupload(start.upload_url ?? `https://rupload.facebook.com/video-upload/${metaGraphVersion()}/${start.video_id}`, token, await i.media[0].bytes());
      videoId = start.video_id;
      await i.saveStaging(videoId);
    }
    // Doku widersprüchlich (PUBLISHED vs. complete) – PUBLISHED laut Ablaufbeschreibung; im ersten Live-Test prüfen
    const fin = await post(`/${i.externalId}/video_reels`, token, { upload_phase: "finish", video_id: videoId, video_state: "PUBLISHED", description: i.text });
    if (fin.success === false) throw new Error("Facebook hat das Reel nicht veröffentlicht.");
    id = fin.post_id ?? videoId;
  } else if (i.media.length === 0) {
    id = (await post(`/${i.externalId}/feed`, token, { message: i.text })).id ?? null;
  } else if (i.media.length === 1) {
    const r = await post(`/${i.externalId}/photos`, token, { url: i.media[0].publicUrl(), caption: i.text, published: "true" });
    id = r.post_id ?? r.id ?? null;
  } else {
    const attached: string[] = [];
    for (const m of i.media) {
      const p = await post(`/${i.externalId}/photos`, token, { url: m.publicUrl(), published: "false" });
      if (!p.id) throw new Error("Facebook lieferte keine Bild-ID.");
      attached.push(JSON.stringify({ media_fbid: p.id }));
    }
    const params: Record<string, string> = { message: i.text };
    attached.forEach((a, n) => (params[`attached_media[${n}]`] = a));
    id = (await post(`/${i.externalId}/feed`, token, params)).id ?? null;
  }
  if (!id) throw new Error("Facebook hat den Beitrag nicht veröffentlicht.");
  let permalink: string | null = null;
  try {
    permalink = (await get<{ permalink_url?: string }>(`/${id}`, token, { fields: "permalink_url" })).permalink_url ?? null;
  } catch {
    permalink = null;
  }
  return { externalId: id, permalink };
}
