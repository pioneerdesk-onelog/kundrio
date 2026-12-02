import { describe, expect, it } from "vitest";
import { pickSentFolder } from "./channels/sent-folder";

describe("Gesendet-Ordner", () => {
  it("nimmt die IMAP-Kennung \\Sent (IONOS: „Gesendete Objekte“)", () => {
    expect(pickSentFolder([{ path: "INBOX", specialUse: "\\Inbox" }, { path: "Gesendete Objekte", specialUse: "\\Sent" }])).toBe("Gesendete Objekte");
  });
  it("sonst übliche Namen, sonst null", () => {
    expect(pickSentFolder([{ path: "INBOX" }, { path: "Sent" }])).toBe("Sent");
    expect(pickSentFolder([{ path: "INBOX" }, { path: "Archiv" }])).toBeNull();
  });
});
