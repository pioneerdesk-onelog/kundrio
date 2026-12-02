// Gemeinsame Typen der Veröffentlichung (ADR-029, P1).
import type { Credentials } from "../channels/types";
import type { SocialFormat } from "./rules";

export type PublishMedia = {
  id: string;
  mime: string;
  size: number;
  /** Dateiinhalt (für Uploads an Meta-Reels, LinkedIn) */
  bytes: () => Promise<Buffer>;
  /** Kurzlebige öffentliche Adresse (nur Bilder; Meta holt sie ab) */
  publicUrl: () => string;
};

export type PublishInput = {
  format: SocialFormat;
  /** Seite, IG-Konto, LinkedIn-Organisation bzw. Kanal */
  externalId: string;
  creds: Credentials;
  text: string;
  title?: string | null;
  media: PublishMedia[];
  aiGenerated: boolean;
  /** Zwischenstand eines früheren Versuchs (IG-Container, FB-Video, LinkedIn-Upload) */
  stagingId: string | null;
  saveStaging: (id: string) => Promise<void>;
};

export type PublishResult = { externalId: string; permalink: string | null };
export type Publisher = (input: PublishInput) => Promise<PublishResult>;
