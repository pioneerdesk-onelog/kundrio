// Veröffentlichen bei LinkedIn (ADR-029, P1): Beiträge von Organisationen (Text, Bild, Video).
// Quellen (geprüft 20.11.2026): learn.microsoft.com/linkedin/marketing/community-management/shares/{posts-api,images-api,videos-api}.
// Mitgliederprofile (w_member_social) folgen mit eigener Verbindungsart.
import { BASES, fetchChecked, fetchJson } from "../channels/http";
import { linkedinHeaders } from "../channels/linkedin";
import { ReauthRequiredError } from "../channels/types";
import type { PublishInput, PublishResult } from "./publish-types";

/** LinkedIn „little text“: reservierte Zeichen escapen, # bleibt für Hashtags. */
export function escapeLittleText(text: string): string {
  return text.replace(/[\\|{}@[\]()<>*_~]/g, (c) => `\\${c}`);
}

const orgUrn = (id: string) => (id.startsWith("urn:li:") ? id : `urn:li:organization:${id}`);

export function buildPost(author: string, text: string, mediaUrn: string | null, title?: string | null) {
  return {
    author,
    commentary: escapeLittleText(text),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(mediaUrn ? { content: { media: { id: mediaUrn, ...(title ? { title: title.slice(0, 200) } : {}) } } } : {}),
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };
}

async function uploadImage(owner: string, token: string, bytes: Buffer): Promise<string> {
  const h = { headers: { ...linkedinHeaders(token), "Content-Type": "application/json" }, secrets: [token] };
  const init = await fetchJson<{ value?: { uploadUrl?: string; image?: string } }>(`${BASES.linkedinApi()}/rest/images?action=initializeUpload`, {
    ...h,
    method: "POST",
    body: JSON.stringify({ initializeUploadRequest: { owner } }),
  });
  if (!init.value?.uploadUrl || !init.value.image) throw new Error("LinkedIn lieferte keine Upload-Adresse für das Bild.");
  await fetchChecked(init.value.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: new Uint8Array(bytes), secrets: [token], timeoutMs: 120_000 });
  return init.value.image;
}

async function uploadVideo(owner: string, token: string, bytes: Buffer): Promise<string> {
  const h = { headers: { ...linkedinHeaders(token), "Content-Type": "application/json" }, secrets: [token] };
  const init = await fetchJson<{ value?: { video?: string; uploadToken?: string; uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[] } }>(
    `${BASES.linkedinApi()}/rest/videos?action=initializeUpload`,
    { ...h, method: "POST", body: JSON.stringify({ initializeUploadRequest: { owner, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false } }) },
  );
  const v = init.value;
  if (!v?.video || !v.uploadInstructions?.length) throw new Error("LinkedIn lieferte keine Upload-Anweisungen für das Video.");
  const etags: string[] = [];
  for (const part of v.uploadInstructions) {
    const { res } = await fetchChecked(part.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Uint8Array(bytes.subarray(part.firstByte, part.lastByte + 1)),
      timeoutMs: 300_000,
    });
    const etag = res.headers.get("etag");
    if (!etag) throw new Error("LinkedIn lieferte kein ETag für einen Video-Teil.");
    etags.push(etag);
  }
  await fetchChecked(`${BASES.linkedinApi()}/rest/videos?action=finalizeUpload`, {
    ...h,
    method: "POST",
    body: JSON.stringify({ finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken ?? "", uploadedPartIds: etags } }),
  });
  return v.video;
}

export async function publishLinkedIn(i: PublishInput): Promise<PublishResult> {
  const token = i.creds.accessToken;
  if (!token) throw new ReauthRequiredError("LinkedIn ist nicht verbunden.");
  const author = orgUrn(i.externalId);
  let mediaUrn = i.stagingId;
  if (!mediaUrn && i.media.length) {
    const m = i.media[0];
    mediaUrn = m.mime.startsWith("video/") ? await uploadVideo(author, token, await m.bytes()) : await uploadImage(author, token, await m.bytes());
    await i.saveStaging(mediaUrn);
  }
  const { res } = await fetchChecked(`${BASES.linkedinApi()}/rest/posts`, {
    method: "POST",
    headers: { ...linkedinHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify(buildPost(author, i.text, mediaUrn, i.title)),
    secrets: [token],
  });
  const id = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id");
  if (!id) throw new Error("LinkedIn hat keine Beitrags-ID zurückgegeben.");
  return { externalId: id, permalink: `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/` };
}

/**
 * Erster Kommentar der Organisation unter dem eigenen Beitrag (Comments API, geprüft 24.11.2026:
 * learn.microsoft.com/linkedin/marketing/community-management/shares/comments-api). Die ID kommt im Header x-restli-id.
 */
export async function commentLinkedIn(i: { creds: PublishInput["creds"]; externalId: string; postUrn: string; text: string }): Promise<string> {
  const token = i.creds.accessToken;
  if (!token) throw new ReauthRequiredError("LinkedIn ist nicht verbunden.");
  const { res, text } = await fetchChecked(`${BASES.linkedinApi()}/rest/socialActions/${encodeURIComponent(i.postUrn)}/comments`, {
    method: "POST",
    headers: { ...linkedinHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ actor: orgUrn(i.externalId), object: i.postUrn, message: { text: i.text } }),
    secrets: [token],
  });
  let body: { commentUrn?: string; id?: string } = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // Antwort ohne JSON: ID nur aus dem Header
  }
  const id = res.headers.get("x-restli-id") ?? body.commentUrn ?? body.id;
  if (!id) throw new Error("LinkedIn hat keine Kommentar-ID zurückgegeben.");
  return String(id);
}
