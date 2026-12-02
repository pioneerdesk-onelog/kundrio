import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ db: {} }));
vi.mock("./system-mail", () => ({ sendSystemMail: vi.fn() }));
import { backupAlarmDue, evaluateOps } from "./backup-watch";

const h = (n: number) => n * 3600 * 1000;
const now = new Date("2026-12-10T12:00:00Z");
const since = new Date("2026-12-01T00:00:00Z");

describe("backupAlarmDue", () => {
  it("kein Alarm, wenn die letzte Sicherung jünger als 26 h ist", () => {
    expect(backupAlarmDue(new Date(now.getTime() - h(25)), null, now, since)).toBe(false);
  });
  it("Alarm, wenn die letzte Sicherung älter als 26 h ist", () => {
    expect(backupAlarmDue(new Date(now.getTime() - h(27)), null, now, since)).toBe(true);
  });
  it("höchstens ein Alarm je 24 h", () => {
    const last = new Date(now.getTime() - h(50));
    expect(backupAlarmDue(last, new Date(now.getTime() - h(3)), now, since)).toBe(false);
    expect(backupAlarmDue(last, new Date(now.getTime() - h(25)), now, since)).toBe(true);
  });
  it("ohne jede Meldung: Gnadenfrist ab Einführung, danach Alarm", () => {
    expect(backupAlarmDue(null, null, new Date(since.getTime() + h(20)), since)).toBe(false);
    expect(backupAlarmDue(null, null, new Date(since.getTime() + h(27)), since)).toBe(true);
  });
});

describe("evaluateOps (Alarm von außen)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const since = new Date("2026-12-01T00:00:00Z");
  const m = (n: number) => new Date(now.getTime() - n * 60_000);
  it("alles in Ordnung", () => {
    expect(evaluateOps(m(60 * 10), m(5), now, since)).toMatchObject({ ok: true, problems: [] });
  });
  it("Sicherung älter als 26 h", () => {
    expect(evaluateOps(m(60 * 27), m(5), now, since).problems).toEqual(["backup_overdue"]);
  });
  it("Worker seit über 30 min ohne Lauf oder nie gelaufen", () => {
    expect(evaluateOps(m(60), m(31), now, since).problems).toEqual(["worker_silent"]);
    expect(evaluateOps(m(60), null, now, since).problems).toEqual(["worker_silent"]);
  });
  it("Gnadenfrist ab Einführung, solange noch keine Sicherung gemeldet ist", () => {
    expect(evaluateOps(null, m(5), new Date("2026-12-01T20:00:00Z"), since).ok).toBe(true);
    expect(evaluateOps(null, m(5), now, since).problems).toEqual(["backup_overdue"]);
  });
});
