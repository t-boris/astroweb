import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeFirestore, type Doc, type FakeFirestore } from "./helpers/fakeFirestore";

/**
 * A profile saved from a birth recovered from a chart picture keeps which values are inferred and their
 * uncertainty on the profile document (BUG-003): created, read back, and dropped by edits that change them.
 */

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeFirestore,
  /** What FieldValue.delete() stands for in the fake store. */
  DELETE: { __fieldValue: "delete" },
}));

/** The fake store, with a field updated to FieldValue.delete() removed as Firestore does. */
function withFieldDeletes(fake: FakeFirestore) {
  type Collection = { doc(id?: string): { id: string; update(value: Doc): Promise<void> } };
  const db = fake.db as { collection(col: string): Collection };
  return {
    ...db,
    collection(col: string) {
      const collection = db.collection(col);
      return {
        ...collection,
        doc(id?: string) {
          const ref = collection.doc(id);
          return {
            ...ref,
            async update(value: Doc) {
              await ref.update(value);
              const stored = fake.all(col).get(ref.id) as Doc;
              for (const [key, v] of Object.entries(value)) if (v === h.DELETE) delete stored[key];
            },
          };
        },
      };
    },
  };
}

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => withFieldDeletes(h.fake),
  FieldValue: { serverTimestamp: () => "TS", delete: () => h.DELETE },
}));
vi.mock("../utils/timezone", () => ({ getTimezoneFromCoords: () => "Africa/Johannesburg" }));

import { createProfile } from "../api/createProfile";
import { getProfile } from "../api/getProfile";
import { listProfiles } from "../api/listProfiles";
import { updateProfile } from "../api/updateProfile";

type Callable = { run: (req: unknown) => Promise<any> };
const call = (fn: unknown, data: Record<string, unknown>, uid: string | null = null) =>
  (fn as Callable).run({ data, auth: uid ? { uid } : undefined, rawRequest: { headers: {} } });
const stored = (id: string) => h.fake.all("profiles").get(id) as Doc;

/** The recovered birth of chart A (Cape Town, 30 Mar 2002, 03:30), saved unchanged. */
const RECOVERED = {
  ownerDeviceId: "device",
  name: "Someone",
  birthDate: "2002-03-30",
  birthTime: "03:30",
  timeUnknown: false,
  birthPlace: "Cape Town, Western Cape, South Africa",
  lat: -33.913,
  lng: 18.335,
};
const ESTIMATE = { source: "chart_image", timeAccuracyMinutes: 1, placeAccuracyKm: 21 };

beforeEach(() => {
  h.fake = createFakeFirestore();
});

async function saveRecovered(estimate: Record<string, unknown> = ESTIMATE): Promise<string> {
  const created = await call(createProfile, { ...RECOVERED, birthEstimate: estimate });
  return created.id as string;
}

describe("creating a profile from a recovered birth", () => {
  it("stores which values are inferred and their uncertainty on the profile document", async () => {
    const id = await saveRecovered();
    expect(stored(id).birthEstimate).toEqual(ESTIMATE);
  });

  it("returns the marker from getProfile and listProfiles, so another device sees it", async () => {
    const id = await saveRecovered();
    const read = await call(getProfile, { profileId: id, ownerDeviceId: "device" });
    expect(read.birthEstimate).toEqual(ESTIMATE);
    const { profiles } = await call(listProfiles, { ownerDeviceId: "device" });
    expect(profiles.find((p: { id: string }) => p.id === id)?.birthEstimate).toEqual(ESTIMATE);
  });

  it("stores only the known fields of the marker", async () => {
    const id = await saveRecovered({ source: "chart_image", placeAccuracyKm: 21 });
    expect(stored(id).birthEstimate).toEqual({ source: "chart_image", placeAccuracyKm: 21 });
  });

  it("stores no marker at all for a profile the user entered", async () => {
    const created = await call(createProfile, RECOVERED);
    expect("birthEstimate" in stored(created.id)).toBe(false);
    const none = await call(createProfile, { ...RECOVERED, birthEstimate: null });
    expect("birthEstimate" in stored(none.id)).toBe(false);
  });

  it("refuses a malformed marker", async () => {
    await expect(call(createProfile, { ...RECOVERED, birthEstimate: { source: "chart_image", timeAccuracyMinutes: -5 } })).rejects.toThrow(
      /birthEstimate/,
    );
    expect(h.fake.all("profiles").size).toBe(0);
  });
});

describe("editing a profile saved from a recovered birth", () => {
  const edit = (id: string, fields: Record<string, unknown>) => call(updateProfile, { profileId: id, ownerDeviceId: "device", ...fields });

  it("keeps the marker when the edit leaves the time and the coordinates as they are", async () => {
    const id = await saveRecovered();
    // The edit form sends every field back, unchanged ones included.
    const updated = await edit(id, { ...RECOVERED, name: "Anna", birthPlace: "Cape Town" });
    expect(updated.birthEstimate).toEqual(ESTIMATE);
    expect(stored(id).birthEstimate).toEqual(ESTIMATE);
  });

  it("drops the time's uncertainty when the time, the date or 'time unknown' changes", async () => {
    const placeOnly = { source: "chart_image", placeAccuracyKm: 21 };
    for (const change of [{ birthTime: "04:10" }, { birthDate: "2002-03-31" }, { birthTime: null, timeUnknown: true }]) {
      const id = await saveRecovered();
      const updated = await edit(id, { ...RECOVERED, ...change });
      expect(updated.birthEstimate, JSON.stringify(change)).toEqual(placeOnly);
      expect(stored(id).birthEstimate).toEqual(placeOnly);
    }
  });

  it("drops the place's uncertainty when the coordinates change", async () => {
    const id = await saveRecovered();
    const updated = await edit(id, { ...RECOVERED, birthPlace: "Stellenbosch", lat: -33.932, lng: 18.86 });
    expect(updated.birthEstimate).toEqual({ source: "chart_image", timeAccuracyMinutes: 1 });
  });

  it("removes the marker when neither value is the recovered one any more", async () => {
    const id = await saveRecovered();
    await edit(id, { birthTime: "04:10" });
    const updated = await edit(id, { lat: 51.5, lng: -0.1 });
    expect(updated.birthEstimate).toBeUndefined();
    expect("birthEstimate" in stored(id)).toBe(false);
  });

  it("never takes a marker from the client on an update", async () => {
    const entered = await call(createProfile, RECOVERED);
    await edit(entered.id, { name: "Anna", birthEstimate: ESTIMATE });
    expect("birthEstimate" in stored(entered.id)).toBe(false);

    const id = await saveRecovered();
    await edit(id, { birthTime: "04:10", birthEstimate: ESTIMATE });
    expect(stored(id).birthEstimate).toEqual({ source: "chart_image", placeAccuracyKm: 21 });
  });

  it("writes only the updatable fields, so a dotted key cannot reach into the marker", async () => {
    const entered = await call(createProfile, RECOVERED);
    // To Firestore's update() a dotted key is a field path: it would write inside birthEstimate, unvalidated.
    await edit(entered.id, { name: "Anna", "birthEstimate.timeAccuracyMinutes": 0.001, "birthEstimate.source": "chart_image", tokens: 500 });
    const doc = stored(entered.id);
    expect(doc.name).toBe("Anna");
    expect(Object.keys(doc).filter((key) => key.startsWith("birthEstimate") || key === "tokens")).toEqual([]);
  });

  it("leaves the marker alone on an update of other fields", async () => {
    const id = await saveRecovered();
    await edit(id, { relocationEnabled: true, currentPlace: "London", currentLat: 51.5, currentLng: -0.1 });
    expect(stored(id).birthEstimate).toEqual(ESTIMATE);
  });
});
