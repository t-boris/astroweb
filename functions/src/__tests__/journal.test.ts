import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createFakeFirestore, type FakeFirestore } from "./helpers/fakeFirestore";

const h = vi.hoisted(() => ({ fake: null as unknown as FakeFirestore, runTask: null as unknown as Mock }));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => h.fake.db,
  FieldValue: { serverTimestamp: () => "TS" },
}));
// No network: the model call is a counted stand-in.
vi.mock("../services/ai/run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/ai/run")>()),
  runTask: (...a: unknown[]) => h.runTask(...a),
}));

import { deleteJournalEntry, getJournal, saveJournalEntry, tailorJournalQuestion } from "../api/journal";
import { archiveProfile } from "../api/archiveProfile";
import { deleteProfile } from "../api/deleteProfile";
import { clearTaskSettingsCache } from "../services/ai/settings";
import { JOURNAL_NO_CONTEXT, countWords } from "../services/journal";
import { JOURNAL_QUESTION_SYSTEM_EN, JOURNAL_QUESTION_SYSTEM_RU } from "../services/ai/defaultPrompts";

type Callable = { run: (req: unknown) => Promise<any> };
const call = (fn: unknown, uid: string | null, data: Record<string, unknown>) =>
  (fn as Callable).run({ data, auth: uid ? { uid } : undefined });

const entries = (profileId = "p1") => h.fake.all(`journalEntries/${profileId}/items`);
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Every collection the journal may write, as JSON: equal before and after means nothing was written. */
const COLLECTIONS = [
  "profiles",
  "journals",
  "journalEntries/p1/items",
  "journalEntries/p2/items",
  "journalEntries/p3/items",
  "journalEntries/p4/items",
  "journalTailorLimits",
];
const store = () => JSON.stringify(COLLECTIONS.map((c) => [c, [...h.fake.all(c).entries()]]));

function expectNoUndefined(value: unknown, path: string): void {
  expect(value, path).not.toBeUndefined();
  if (value && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) expectNoUndefined(v, `${path}.${key}`);
  }
}

const NOTE = "Started my first job as a nurse at the city hospital.";
const QUESTION = "What helped you feel at home among the nurses in your first week?";
const answering = (text = QUESTION) => ({
  text,
  model: "claude-haiku-5-5-20261101",
  provider: "anthropic",
  usage: { inputTokens: 120, outputTokens: 20, webSearches: 0 },
  costUsd: 0.00002,
});

async function create(note = NOTE, over: Record<string, unknown> = {}, profileId = "p1") {
  const res = await call(saveJournalEntry, "u1", { profileId, date: "2025-09-01", note, timeZone: "Europe/Berlin", ...over });
  return res.entry;
}
const tailor = (entryId: string, over: Record<string, unknown> = {}) =>
  call(tailorJournalQuestion, "u1", {
    profileId: "p1",
    entryId,
    noteText: NOTE,
    confirmed: true,
    language: "en",
    ...over,
  });

beforeEach(() => {
  h.fake = createFakeFirestore();
  h.runTask = vi.fn().mockResolvedValue(answering());
  clearTaskSettingsCache();
  h.fake.seed("profiles", "p1", {
    ownerUid: "u1",
    ownerDeviceId: "d1",
    name: "Zoryana Belova",
    birthDate: "1987-03-14",
    birthTime: "06:45",
    birthPlace: "Vladivostok, Russia",
    lat: 43.12,
    lng: 131.89,
    timezone: "Asia/Vladivostok",
  });
  h.fake.seed("profiles", "p2", { ownerUid: "u1", ownerDeviceId: "d1", name: "Second", birthDate: "1990-01-01" });
  h.fake.seed("profiles", "p3", { ownerUid: "u2", ownerDeviceId: "d3", name: "Other account" });
  h.fake.seed("profiles", "p4", { ownerDeviceId: "d4", name: "Device only" });
});

afterEach(() => {
  vi.useRealTimers();
  // Firestore rejects undefined values; the fake does not, so check every stored document here.
  for (const col of COLLECTIONS) {
    for (const [id, doc] of h.fake.all(col)) expectNoUndefined(doc, `${col}/${id}`);
  }
});

describe("access: signed-in owner only (DEC-005)", () => {
  beforeEach(() => {
    h.fake.seed("journalEntries/p1/items", "e1", { date: "2025-09-01", note: NOTE, answer: "", tailored: null, createdAt: "x", updatedAt: "x" });
    h.fake.seed("journalEntries/p4/items", "e1", { date: "2025-09-01", note: NOTE, answer: "", tailored: null, createdAt: "x", updatedAt: "x" });
  });

  const callables = (profileId: string) =>
    [
      ["getJournal", getJournal, { profileId, timeZone: "Europe/Berlin" }],
      ["saveJournalEntry", saveJournalEntry, { profileId, date: "2026-01-02", note: "Moved to Lisbon", timeZone: "Europe/Berlin" }],
      ["saveJournalEntry (edit)", saveJournalEntry, { profileId, entryId: "e1", answer: "changed" }],
      ["deleteJournalEntry", deleteJournalEntry, { profileId, entryId: "e1" }],
      ["tailorJournalQuestion", tailorJournalQuestion, { profileId, entryId: "e1", noteText: NOTE, confirmed: true }],
    ] as const;

  for (const [name, fn, data] of callables("p1")) {
    it(`${name}: signed out is unauthenticated, even with the owner's device id`, async () => {
      const before = store();
      await expect(call(fn, null, data)).rejects.toMatchObject({ code: "unauthenticated" });
      await expect(call(fn, null, { ...data, ownerDeviceId: "d1" })).rejects.toMatchObject({ code: "unauthenticated" });
      expect(store()).toBe(before);
      expect(h.runTask).not.toHaveBeenCalled();
    });

    it(`${name}: another account is denied`, async () => {
      const before = store();
      await expect(call(fn, "u2", data)).rejects.toMatchObject({ code: "permission-denied" });
      expect(store()).toBe(before);
      expect(h.runTask).not.toHaveBeenCalled();
    });
  }

  for (const [name, fn, data] of callables("p4")) {
    it(`${name}: a device-only profile is denied, even to its device`, async () => {
      const before = store();
      await expect(call(fn, "u1", data)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(call(fn, "u1", { ...data, ownerDeviceId: "d4" })).rejects.toMatchObject({ code: "permission-denied" });
      expect(store()).toBe(before);
      expect(h.runTask).not.toHaveBeenCalled();
    });
  }

  it("an unknown profile is not found and nothing is written", async () => {
    const before = store();
    await expect(call(getJournal, "u1", { profileId: "missing", timeZone: "UTC" })).rejects.toMatchObject({ code: "not-found" });
    expect(store()).toBe(before);
  });
});

describe("entries (REQ-001, DEC-013, DEC-018)", () => {
  it("a saved entry shows on its date in that profile's journal", async () => {
    vi.setSystemTime(new Date("2026-12-07T10:00:00.000Z"));
    const entry = await create(NOTE, { answer: "  I asked for help early.  " });
    expect(entry).toEqual({
      id: expect.any(String),
      date: "2025-09-01",
      note: NOTE,
      answer: "I asked for help early.",
      tailored: null,
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
    });
    const res = await call(getJournal, "u1", { profileId: "p1", timeZone: "Europe/Berlin" });
    expect(res.entries).toEqual([entry]);
    expect(res.journal).toEqual({ timeZone: "Europe/Berlin", createdAt: "2026-12-07T10:00:00.000Z" });
    expect(res.tailorQuota).toEqual({ used: 0, limit: 20 });
    expect(Object.keys(res).sort()).toEqual(["entries", "journal", "tailorQuota"]);
  });

  it("a new entry without an answer stores an empty answer", async () => {
    const entry = await create("Moved to Lisbon for good");
    expect(entry.answer).toBe("");
    expect(entries().get(entry.id)).toMatchObject({ answer: "", tailored: null });
  });

  it("each profile shows only its own entries (two profiles of one owner)", async () => {
    await create("First profile event here");
    await create("Second profile event here", {}, "p2");
    const one = await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" });
    const two = await call(getJournal, "u1", { profileId: "p2", timeZone: "UTC" });
    expect(one.entries.map((e: { note: string }) => e.note)).toEqual(["First profile event here"]);
    expect(two.entries.map((e: { note: string }) => e.note)).toEqual(["Second profile event here"]);
  });

  it("stores the time zone of the first open and ignores a later different one", async () => {
    const first = await call(getJournal, "u1", { profileId: "p1", timeZone: "Europe/Moscow" });
    expect(first.journal.timeZone).toBe("Europe/Moscow");
    const stored = { ...h.fake.all("journals").get("p1") };
    const later = await call(getJournal, "u1", { profileId: "p1", timeZone: "America/New_York" });
    expect(later.journal).toEqual(first.journal);
    await create("Another event in the same journal", { timeZone: "Asia/Tokyo" });
    expect(h.fake.all("journals").get("p1")).toEqual(stored);
  });

  it("the first saved entry creates the journal with its time zone; a missing or unknown zone is UTC", async () => {
    await create(NOTE, { timeZone: "Asia/Tokyo" });
    expect(h.fake.all("journals").get("p1")).toMatchObject({ profileId: "p1", timeZone: "Asia/Tokyo" });
    const res = await call(getJournal, "u1", { profileId: "p2", timeZone: "Not/AZone" });
    expect(res.journal.timeZone).toBe("UTC");
  });

  it("sorts entries by date, then by the time they were created", async () => {
    const seed = (id: string, date: string, createdAt: string) =>
      h.fake.seed("journalEntries/p1/items", id, { date, note: id, answer: "", tailored: null, createdAt, updatedAt: createdAt });
    seed("a", "2026-05-01", "2026-06-02T00:00:00.000Z");
    seed("b", "2026-05-01", "2026-06-01T00:00:00.000Z");
    seed("c", "2025-12-31", "2026-06-03T00:00:00.000Z");
    const res = await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" });
    expect(res.entries.map((e: { id: string }) => e.id)).toEqual(["c", "b", "a"]);
  });

  it("editing the date moves the same entry and keeps its note and answer", async () => {
    const entry = await create(NOTE, { answer: "I asked for help early." });
    const res = await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, date: "2025-10-15" });
    expect(res.entry).toMatchObject({ id: entry.id, date: "2025-10-15", note: NOTE, answer: "I asked for help early." });
    const journal = await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" });
    expect(journal.entries).toHaveLength(1);
    expect(journal.entries[0]).toMatchObject({ id: entry.id, date: "2025-10-15" });
    expect(entries().size).toBe(1);
  });

  it("editing the note keeps the date and the answer", async () => {
    const entry = await create(NOTE, { answer: "I asked for help early." });
    const res = await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, note: "  Started at the children's ward.  " });
    expect(res.entry).toMatchObject({ id: entry.id, date: "2025-09-01", note: "Started at the children's ward.", answer: "I asked for help early." });
    expect(entries().get(entry.id)).toMatchObject({ note: "Started at the children's ward.", answer: "I asked for help early." });
  });

  it("editing the answer changes only the answer and the update time", async () => {
    vi.setSystemTime(new Date("2026-12-07T10:00:00.000Z"));
    const entry = await create(NOTE, { answer: "First thought" });
    vi.setSystemTime(new Date("2026-12-08T09:30:00.000Z"));
    const res = await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, answer: "A clearer answer" });
    expect(res.entry).toEqual({ ...entry, answer: "A clearer answer", updatedAt: "2026-12-08T09:30:00.000Z" });
    expect(entries().get(entry.id)).toMatchObject({ answer: "A clearer answer", createdAt: "2026-12-07T10:00:00.000Z" });
  });

  it("an edit keeps a stored tailored question", async () => {
    const entry = await create();
    await tailor(entry.id);
    const res = await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, answer: "Kind colleagues" });
    expect(res.entry.tailored).toMatchObject({ text: QUESTION, noteHash: sha256(NOTE) });
  });

  it("deleting removes one entry and keeps the others, the journal and the profile", async () => {
    const a = await create("Event number one here");
    const b = await create("Event number two here");
    const c = await call(saveJournalEntry, "u1", { profileId: "p2", date: "2025-01-01", note: "Other profile entry" });
    expect(await call(deleteJournalEntry, "u1", { profileId: "p1", entryId: a.id })).toEqual({ deleted: true });
    expect([...entries().keys()]).toEqual([b.id]);
    expect(entries("p2").has(c.entry.id)).toBe(true);
    expect(h.fake.all("journals").has("p1")).toBe(true);
    expect(h.fake.all("profiles").has("p1")).toBe(true);
    expect(await call(deleteJournalEntry, "u1", { profileId: "p1", entryId: a.id })).toEqual({ deleted: false });
    // An id of another profile's entry deletes nothing.
    expect(await call(deleteJournalEntry, "u1", { profileId: "p1", entryId: c.entry.id })).toEqual({ deleted: false });
    expect(entries("p2").size).toBe(1);
  });

  it("archiving and restoring the profile keeps the entries", async () => {
    const entry = await create();
    await call(archiveProfile, "u1", { profileId: "p1", archived: true });
    expect(h.fake.all("profiles").get("p1")).toMatchObject({ archived: true });
    expect((await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" })).entries).toEqual([entry]);
    await call(archiveProfile, "u1", { profileId: "p1", archived: false });
    expect((await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" })).entries).toEqual([entry]);
  });

  it("deleting the profile removes its entries and its journal, and nothing of other profiles", async () => {
    await create("Event number one here");
    await create("Event number two here");
    await create("Other profile entry", {}, "p2");
    await call(deleteProfile, "u1", { profileId: "p1" });
    expect(h.fake.all("profiles").has("p1")).toBe(false);
    expect(entries().size).toBe(0);
    expect(h.fake.all("journals").has("p1")).toBe(false);
    expect(entries("p2").size).toBe(1);
    expect(h.fake.all("journals").has("p2")).toBe(true);
  });
});

describe("validation (contract item 2)", () => {
  const refused = async (data: Record<string, unknown>, code = "invalid-argument") => {
    const before = store();
    await expect(call(saveJournalEntry, "u1", { profileId: "p1", ...data })).rejects.toMatchObject({ code });
    expect(store()).toBe(before);
  };

  it("needs a real calendar date from 1900-01-01 to 2100-12-31", async () => {
    for (const date of [undefined, "", "2026-02-30", "2026-13-01", "2026-1-2", "02.01.2026", "1899-12-31", "2101-01-01", 20260102]) {
      await refused({ date, note: NOTE });
    }
    expect((await create(NOTE, { date: "1900-01-01" })).date).toBe("1900-01-01");
    expect((await create(NOTE, { date: "2100-12-31" })).date).toBe("2100-12-31");
    expect((await create(NOTE, { date: "2024-02-29" })).date).toBe("2024-02-29");
  });

  it("needs a note of 1 to 2000 characters after trimming", async () => {
    for (const note of [undefined, null, "", "   \n ", 42, "x".repeat(2001)]) {
      await refused({ date: "2025-09-01", note });
    }
    expect((await create(`  ${"x".repeat(2000)}  `)).note).toHaveLength(2000);
  });

  it("takes an answer of at most 4000 characters after trimming", async () => {
    await refused({ date: "2025-09-01", note: NOTE, answer: "a".repeat(4001) });
    await refused({ date: "2025-09-01", note: NOTE, answer: 7 });
    expect((await create(NOTE, { answer: `${"a".repeat(4000)}  ` })).answer).toHaveLength(4000);
  });

  it("checks every edited field and the entry id, and refuses an edit without a field", async () => {
    const entry = await create();
    await refused({ entryId: entry.id });
    await refused({ entryId: entry.id, timeZone: "UTC" });
    await refused({ entryId: entry.id, date: "2026-02-30" });
    await refused({ entryId: entry.id, note: "  " });
    await refused({ entryId: entry.id, answer: "a".repeat(4001) });
    await refused({ entryId: entry.id, date: "2026-01-01", note: "" });
    for (const entryId of ["", "a/b", "x".repeat(201), 12, ".."]) await refused({ entryId, answer: "x" });
    await refused({ entryId: "no-such-entry", answer: "x" }, "not-found");
    for (const entryId of ["", "a/b", "x".repeat(201)]) {
      await expect(call(deleteJournalEntry, "u1", { profileId: "p1", entryId })).rejects.toMatchObject({ code: "invalid-argument" });
      await expect(tailor(entryId as string)).rejects.toMatchObject({ code: "invalid-argument" });
    }
    expect(entries().get(entry.id)).toMatchObject({ note: NOTE, date: "2025-09-01", answer: "" });
  });

  it("refuses the 1001st entry of a journal with JOURNAL_FULL", async () => {
    for (let i = 0; i < 999; i += 1) {
      h.fake.seed("journalEntries/p1/items", `s${i}`, { date: "2020-01-01", note: "n", answer: "", tailored: null, createdAt: "x", updatedAt: "x" });
    }
    await create("Entry one thousand here");
    expect(entries().size).toBe(1000);
    await refused({ date: "2025-09-01", note: NOTE }, "resource-exhausted");
    await expect(create()).rejects.toMatchObject({ message: "JOURNAL_FULL" });
    expect(entries().size).toBe(1000);
    // Edits stay possible in a full journal.
    const edited = await call(saveJournalEntry, "u1", { profileId: "p1", entryId: "s0", answer: "Still editable" });
    expect(edited.entry.answer).toBe("Still editable");
  });
});

describe("tailoring the reflection question (DEC-004, DEC-012, DEC-016, DEC-019, DEC-020)", () => {
  const quota = async () => (await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" })).tailorQuota;

  it("refuses a missing confirmation or changed text without contacting anyone", async () => {
    const entry = await create();
    const before = store();
    for (const confirmed of [undefined, false, "true", 1]) {
      await expect(tailor(entry.id, { confirmed })).rejects.toMatchObject({ code: "failed-precondition", message: "CONFIRMATION_REQUIRED" });
    }
    for (const noteText of [`${NOTE} `, NOTE.toUpperCase(), "Something else entirely", undefined]) {
      await expect(tailor(entry.id, { noteText })).rejects.toMatchObject({ code: "failed-precondition", message: "NOTE_CHANGED" });
    }
    expect(h.runTask).not.toHaveBeenCalled();
    expect(store()).toBe(before);
  });

  it("ignores a provider a client still sends", async () => {
    const entry = await create();
    const res = await tailor(entry.id, { provider: "openai" });
    expect(res.outcome).toBe("tailored");
    const [settings] = h.runTask.mock.calls[0];
    expect(settings).toMatchObject({ model: "claude-haiku-5-5" });
    expect(entries().get(entry.id)?.tailored).toMatchObject({ provider: "anthropic" });
  });

  it("no journal response names the AI provider or model, while the stored entry keeps them for the admin", async () => {
    const LEAK = /anthropic|openai|gemini|google|claude|haiku|sonnet|opus|gpt|"model"|"provider"/i;
    const entry = await create();
    const responses: unknown[] = [entry];
    const tailored = await tailor(entry.id);
    expect(tailored.outcome).toBe("tailored");
    responses.push(tailored);
    const cached = await tailor(entry.id);
    expect(cached.outcome).toBe("tailored");
    expect(h.runTask).toHaveBeenCalledTimes(1);
    responses.push(cached);
    responses.push(await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, answer: "Kind colleagues" }));
    const opened = await call(getJournal, "u1", { profileId: "p1", timeZone: "UTC" });
    expect(opened.entries[0].tailored).toEqual({ text: QUESTION, noteHash: sha256(NOTE), createdAt: expect.any(String) });
    responses.push(opened);
    const other = await create("Another event worth a question");
    responses.push(await call(deleteJournalEntry, "u1", { profileId: "p1", entryId: other.id }));
    for (const response of responses) expect(JSON.stringify(response)).not.toMatch(LEAK);
    expect(entries().get(entry.id)?.tailored).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5-20261101" });
  });

  it("does not reuse a stored question once the admin switched the task to another provider", async () => {
    const entry = await create();
    await tailor(entry.id);
    h.fake.seed("aiSettings", "journalQuestion", { model: "gpt-6.2-sol" });
    clearTaskSettingsCache();
    h.runTask.mockResolvedValueOnce({ ...answering("What surprised you most in that first week?"), model: "gpt-6.2-sol-2026-11-01", provider: "openai" });
    const res = await tailor(entry.id);
    expect(res.entry.tailored).toEqual({ text: "What surprised you most in that first week?", noteHash: sha256(NOTE), createdAt: expect.any(String) });
    expect(h.runTask).toHaveBeenCalledTimes(2);
    expect(h.runTask.mock.calls[1][0]).toMatchObject({ model: "gpt-6.2-sol" });
    expect(entries().get(entry.id)?.tailored).toMatchObject({ provider: "openai", model: "gpt-6.2-sol-2026-11-01" });
    // Same text and the same provider again: answered from the entry.
    await tailor(entry.id);
    expect(h.runTask).toHaveBeenCalledTimes(2);
    expect(await quota()).toEqual({ used: 2, limit: 20 });
  });

  it("a note of fewer than 3 words has too little context: no call and no quota", async () => {
    for (const note of ["New job", "New job — !"]) {
      const entry = await create(note);
      const res = await tailor(entry.id, { noteText: note });
      expect(res).toEqual({ outcome: "too_little_context", entry });
    }
    expect(h.runTask).not.toHaveBeenCalled();
    expect(h.fake.all("journalTailorLimits").size).toBe(0);
    expect(await quota()).toEqual({ used: 0, limit: 20 });
  });

  it("counts words as pieces with a letter or digit", () => {
    expect(countWords("New job")).toBe(2);
    expect(countWords("  New   job — Berlin ")).toBe(3);
    expect(countWords("Переехал в Москву")).toBe(3);
    expect(countWords("follow-up 2 weeks")).toBe(3);
    expect(countWords(" — ... ")).toBe(0);
  });

  it("stores the question with the note hash (and, server-side only, the answering model); only the note reaches the model", async () => {
    vi.setSystemTime(new Date("2026-12-07T10:00:00.000Z"));
    const entry = await create(NOTE, { answer: "Kind colleagues" });
    const res = await tailor(entry.id);
    const tailored = { text: QUESTION, noteHash: sha256(NOTE), createdAt: "2026-12-07T10:00:00.000Z" };
    expect(res).toEqual({ outcome: "tailored", entry: { ...entry, tailored } });
    expect(entries().get(entry.id)).toMatchObject({
      tailored: { ...tailored, provider: "anthropic", model: "claude-haiku-5-5-20261101" },
      note: NOTE,
      answer: "Kind colleagues",
      date: "2025-09-01",
    });
    expect(h.runTask).toHaveBeenCalledTimes(1);

    const [settings, prompt] = h.runTask.mock.calls[0];
    expect(settings).toMatchObject({ taskId: "journalQuestion", model: "claude-haiku-5-5" });
    expect(prompt.userPrompt).toBe(NOTE);
    expect(prompt.systemInstruction).toBe(JOURNAL_QUESTION_SYSTEM_EN.replace("{{language}}", "English"));
    expect(prompt.images).toBeUndefined();
    const sent = JSON.stringify(prompt);
    for (const secret of ["Zoryana", "Belova", "1987-03-14", "06:45", "Vladivostok", "Asia/Vladivostok", "2025-09-01", "Kind colleagues"]) {
      expect(sent).not.toContain(secret);
    }
    expect(await quota()).toEqual({ used: 1, limit: 20 });
  });

  it("writes the question in Russian on request", async () => {
    const entry = await create();
    await tailor(entry.id, { language: "ru" });
    const [, prompt] = h.runTask.mock.calls[0];
    expect(prompt.systemInstruction).toBe(JOURNAL_QUESTION_SYSTEM_RU);
    expect(prompt.userPrompt).toBe(NOTE);
  });

  it("answers the same text again from the entry: no new call and no quota", async () => {
    const entry = await create();
    const first = await tailor(entry.id);
    const before = store();
    const again = await tailor(entry.id);
    expect(again).toEqual(first);
    expect(h.runTask).toHaveBeenCalledTimes(1);
    expect(store()).toBe(before);
    expect(await quota()).toEqual({ used: 1, limit: 20 });
  });

  it("changed note text needs a new confirmation and is sent again", async () => {
    const entry = await create();
    await tailor(entry.id);
    const edited = "Started my first job as a nurse at the children's ward.";
    await call(saveJournalEntry, "u1", { profileId: "p1", entryId: entry.id, note: edited });
    await expect(tailor(entry.id)).rejects.toMatchObject({ message: "NOTE_CHANGED" });
    h.runTask.mockResolvedValueOnce(answering("What did the children teach you in those first days?"));
    const res = await tailor(entry.id, { noteText: edited });
    expect(res.outcome).toBe("tailored");
    expect(res.entry.tailored).toMatchObject({ text: "What did the children teach you in those first days?", noteHash: sha256(edited) });
    expect(h.runTask).toHaveBeenCalledTimes(2);
    expect(h.runTask.mock.calls[1][1].userPrompt).toBe(edited);
  });

  it("a provider failure gives provider_failed and stores no question", async () => {
    const entry = await create();
    h.runTask.mockRejectedValueOnce(new Error("Anthropic API 529: overloaded"));
    const res = await tailor(entry.id);
    expect(res).toEqual({ outcome: "provider_failed", entry });
    expect(entries().get(entry.id)).toMatchObject({ tailored: null });
    // The note was sent, so the request counts.
    expect(await quota()).toEqual({ used: 1, limit: 20 });
  });

  it("the model's no-context marker or an empty answer gives too_little_context", async () => {
    expect(JOURNAL_QUESTION_SYSTEM_EN).toContain(JOURNAL_NO_CONTEXT);
    expect(JOURNAL_QUESTION_SYSTEM_RU).toContain(JOURNAL_NO_CONTEXT);
    const entry = await create();
    for (const text of [JOURNAL_NO_CONTEXT, " NO_CONTEXT\n", ""]) {
      h.runTask.mockResolvedValueOnce(answering(text));
      expect(await tailor(entry.id)).toEqual({ outcome: "too_little_context", entry });
    }
    expect(entries().get(entry.id)).toMatchObject({ tailored: null });
    expect(h.runTask).toHaveBeenCalledTimes(3);
  });

  it("the 21st request of a UTC day is limit_reached with no call; the next UTC day works again", async () => {
    vi.setSystemTime(new Date("2026-12-07T08:00:00.000Z"));
    const notes = Array.from({ length: 21 }, (_, i) => `Moved to city number ${i + 1} for a new job`);
    const created = [];
    for (const note of notes) created.push(await create(note));
    for (let i = 0; i < 20; i += 1) {
      expect((await tailor(created[i].id, { noteText: notes[i] })).outcome).toBe("tailored");
    }
    expect(h.runTask).toHaveBeenCalledTimes(20);
    expect(await quota()).toEqual({ used: 20, limit: 20 });

    const before = store();
    expect(await tailor(created[20].id, { noteText: notes[20] })).toEqual({ outcome: "limit_reached", entry: created[20] });
    vi.setSystemTime(new Date("2026-12-07T23:59:59.000Z"));
    expect((await tailor(created[20].id, { noteText: notes[20] })).outcome).toBe("limit_reached");
    expect(h.runTask).toHaveBeenCalledTimes(20);
    expect(store()).toBe(before);
    // A stored question is still shown on a capped day: it needs no request.
    expect((await tailor(created[0].id, { noteText: notes[0] })).outcome).toBe("tailored");
    expect(h.runTask).toHaveBeenCalledTimes(20);

    vi.setSystemTime(new Date("2026-12-08T00:00:01.000Z"));
    expect(await quota()).toEqual({ used: 0, limit: 20 });
    expect((await tailor(created[20].id, { noteText: notes[20] })).outcome).toBe("tailored");
    expect(h.runTask).toHaveBeenCalledTimes(21);
    expect(h.fake.all("journalTailorLimits").get("u1")).toEqual({ day: "2026-12-08", count: 1 });
  });

  it("counts the quota per account, not per profile", async () => {
    h.fake.seed("journalTailorLimits", "u1", { day: new Date().toISOString().slice(0, 10), count: 20 });
    const own = await create();
    const other = await create(NOTE, {}, "p2");
    expect((await tailor(own.id)).outcome).toBe("limit_reached");
    expect((await tailor(other.id, { profileId: "p2" })).outcome).toBe("limit_reached");
    h.fake.seed("profiles", "p5", { ownerUid: "u2", name: "Another account" });
    const theirs = await call(saveJournalEntry, "u2", { profileId: "p5", date: "2025-09-01", note: NOTE });
    const res = await call(tailorJournalQuestion, "u2", {
      profileId: "p5",
      entryId: theirs.entry.id,
      noteText: NOTE,
      confirmed: true,
    });
    expect(res.outcome).toBe("tailored");
    expect(h.runTask).toHaveBeenCalledTimes(1);
  });

  it("an unknown entry is not found and nothing is sent", async () => {
    await expect(tailor("no-such-entry")).rejects.toMatchObject({ code: "not-found" });
    expect(h.runTask).not.toHaveBeenCalled();
  });
});
