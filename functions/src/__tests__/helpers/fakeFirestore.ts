/**
 * Minimal in-memory stand-in for the parts of the Firestore Admin SDK that the
 * wallet, GA4 and webhook code uses: collections, docs (get/set/update),
 * equality `where` + `limit`, and transactions (reads first, writes on commit).
 * A commit applies all of its writes or none of them.
 */
export type Doc = Record<string, unknown>;

export interface Ref {
  col: string;
  id: string;
  get(): Promise<Snap>;
  set(value: Doc, opts?: { merge?: boolean }): Promise<void>;
  /** Fails when the document already exists, like the Admin SDK. */
  create(value: Doc): Promise<void>;
  update(value: Doc): Promise<void>;
  delete(): Promise<void>;
  /** Subcollection: stored under the path "<col>/<id>/<name>". */
  collection(name: string): ReturnType<Db["collection"]>;
}

interface Snap {
  exists: boolean;
  id: string;
  ref: Ref;
  data(): Doc | undefined;
}

export interface FakeFirestore {
  db: unknown;
  /** All documents of a collection, keyed by id. */
  all(col: string): Map<string, Doc>;
  seed(col: string, id: string, doc: Doc): void;
  /**
   * Makes the next `times` commits (a single write, a batch or a transaction) that write to `col` fail as an
   * outage would: the commit throws and none of its writes is applied.
   */
  failWrites(col: string, times?: number): void;
}

type Db = { collection(col: string): { doc(id?: string): Ref } };

export function createFakeFirestore(): FakeFirestore {
  const store = new Map<string, Map<string, Doc>>();
  const failing = new Map<string, number>();
  let auto = 0;

  const colMap = (col: string) => {
    let m = store.get(col);
    if (!m) {
      m = new Map();
      store.set(col, m);
    }
    return m;
  };

  const isPlainMap = (v: unknown): v is Doc =>
    typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  /** set(..., { merge: true }) merges nested maps field by field, like Firestore; arrays and other values are replaced. */
  const deepMerge = (prev: Doc, next: Doc): Doc => {
    const out: Doc = { ...prev };
    for (const [key, value] of Object.entries(next)) {
      out[key] = isPlainMap(value) && isPlainMap(prev[key]) ? deepMerge(prev[key] as Doc, value) : value;
    }
    return out;
  };
  const applySet = (col: string, id: string, value: Doc, opts?: { merge?: boolean }) => {
    const prev = colMap(col).get(id);
    colMap(col).set(id, opts?.merge && prev ? deepMerge(prev, value) : { ...value });
  };
  const applyUpdate = (col: string, id: string, value: Doc) => {
    colMap(col).set(id, { ...(colMap(col).get(id) ?? {}), ...value });
  };
  const mustNotExist = (col: string, id: string) => {
    if (colMap(col).has(id)) throw new Error("ALREADY_EXISTS");
  };

  /** One write of a commit: its checks all run before any write is applied. */
  interface Write {
    col: string;
    check?: () => void;
    apply: () => void;
  }
  const commit = (writes: Write[]) => {
    for (const col of new Set(writes.map((w) => w.col))) {
      const left = failing.get(col) ?? 0;
      if (left > 0) {
        failing.set(col, left - 1);
        throw new Error(`UNAVAILABLE: injected write failure on ${col}`);
      }
    }
    writes.forEach((w) => w.check?.());
    writes.forEach((w) => w.apply());
  };

  const makeRef = (col: string, id: string): Ref => {
    const ref: Ref = {
      col,
      id,
      delete: async () => commit([{ col, apply: () => colMap(col).delete(id) }]),
      collection: (name: string) => db.collection(`${col}/${id}/${name}`),
      get: async () => {
        const d = colMap(col).get(id);
        return { exists: d !== undefined, id, ref, data: () => (d ? { ...d } : undefined) };
      },
      set: async (value, opts) => commit([{ col, apply: () => applySet(col, id, value, opts) }]),
      create: async (value) => commit([{ col, check: () => mustNotExist(col, id), apply: () => applySet(col, id, value) }]),
      update: async (value) => commit([{ col, apply: () => applyUpdate(col, id, value) }]),
    };
    return ref;
  };

  type Filter = [field: string, op: string, value: unknown];
  interface Query {
    __query: true;
    col: string;
    filters: Filter[];
    max: number;
    order: [field: string, dir: "asc" | "desc"] | null;
    where(field: string, op: string, value: unknown): Query;
    orderBy(field: string, dir?: "asc" | "desc"): Query;
    limit(n: number): Query;
    select(...fields: string[]): Query;
    get(): Promise<ReturnType<typeof runQuery>>;
    count(): { get(): Promise<{ data(): { count: number } }> };
  }

  /** Comparable form of a stored/queried value: Timestamp-likes -> millis. */
  const norm = (v: unknown): unknown => {
    const o = v as { __ts?: number; toDate?: () => Date } | null;
    if (o && typeof o === "object") {
      if (typeof o.__ts === "number") return o.__ts;
      if (typeof o.toDate === "function") return o.toDate().getTime();
    }
    return v;
  };
  const matches = (d: Doc, [field, op, value]: Filter) => {
    const a = norm(d[field]) as number | string;
    const b = norm(value) as number | string;
    if (op === "==") return a === b;
    if (a === undefined || a === null) return false;
    if (op === ">=") return a >= b;
    if (op === ">") return a > b;
    if (op === "<=") return a <= b;
    if (op === "<") return a < b;
    throw new Error(`unsupported where operator ${op}`);
  };

  const makeQuery = (
    col: string,
    filters: Filter[],
    max = Infinity,
    order: Query["order"] = null,
  ): Query => ({
    __query: true,
    col,
    filters,
    max,
    order,
    where: (field, op, value) => makeQuery(col, [...filters, [field, op, value]], max, order),
    orderBy: (field, dir = "asc") => makeQuery(col, filters, max, [field, dir]),
    limit: (n) => makeQuery(col, filters, n, order),
    select: () => makeQuery(col, filters, max, order),
    get: async () => runQuery(makeQuery(col, filters, max, order)),
    count: () => ({
      get: async () => ({ data: () => ({ count: runQuery(makeQuery(col, filters, Infinity, null)).docs.length }) }),
    }),
  });

  const runQuery = (q: { col: string; filters: Filter[]; max: number; order: Query["order"] }) => {
    let entries = [...colMap(q.col).entries()].filter(([, d]) => q.filters.every((f) => matches(d, f)));
    if (q.order) {
      const [field, dir] = q.order;
      entries = entries.sort(([, x], [, y]) => {
        const a = norm(x[field]) as number | string;
        const b = norm(y[field]) as number | string;
        return (a < b ? -1 : a > b ? 1 : 0) * (dir === "desc" ? -1 : 1);
      });
    }
    const docs = entries.slice(0, q.max).map(([id, d]) => ({ id, ref: makeRef(q.col, id), data: () => ({ ...d }) }));
    return {
      empty: docs.length === 0,
      docs,
      forEach: (fn: (d: (typeof docs)[number]) => void) => docs.forEach(fn),
    };
  };

  const db = {
    collection(col: string) {
      return {
        doc: (id?: string): Ref => makeRef(col, id ?? `auto${++auto}`),
        add: async (value: Doc): Promise<Ref> => {
          const ref = makeRef(col, `auto${++auto}`);
          commit([{ col, apply: () => applySet(col, ref.id, value) }]);
          return ref;
        },
        where: (field: string, op: string, value: unknown) => makeQuery(col, []).where(field, op, value),
        orderBy: (field: string, dir?: "asc" | "desc") => makeQuery(col, []).orderBy(field, dir),
        limit: (n: number) => makeQuery(col, []).limit(n),
        select: () => makeQuery(col, []),
        count: () => makeQuery(col, []).count(),
        get: () => makeQuery(col, []).get(),
      };
    },
    getAll: async (...refs: Ref[]) => Promise.all(refs.map((r) => r.get())),
    batch() {
      const ops: Write[] = [];
      return {
        set(ref: Ref, value: Doc, opts?: { merge?: boolean }) {
          ops.push({ col: ref.col, apply: () => applySet(ref.col, ref.id, value, opts) });
        },
        update(ref: Ref, value: Doc) {
          ops.push({ col: ref.col, apply: () => applyUpdate(ref.col, ref.id, value) });
        },
        delete(ref: Ref) {
          ops.push({ col: ref.col, apply: () => colMap(ref.col).delete(ref.id) });
        },
        async commit() {
          commit(ops);
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const writes: Write[] = [];
      const tx = {
        async get(target: Ref | Query) {
          if ("__query" in target) return runQuery(target);
          return target.get();
        },
        set(ref: Ref, value: Doc, opts?: { merge?: boolean }) {
          writes.push({ col: ref.col, apply: () => applySet(ref.col, ref.id, value, opts) });
        },
        /** Fails the whole commit when the document already exists, like the Admin SDK. */
        create(ref: Ref, value: Doc) {
          writes.push({ col: ref.col, check: () => mustNotExist(ref.col, ref.id), apply: () => applySet(ref.col, ref.id, value) });
        },
        update(ref: Ref, value: Doc) {
          writes.push({ col: ref.col, apply: () => applyUpdate(ref.col, ref.id, value) });
        },
        delete(ref: Ref) {
          writes.push({ col: ref.col, apply: () => colMap(ref.col).delete(ref.id) });
        },
      };
      const result = await fn(tx);
      commit(writes);
      return result;
    },
  };

  return {
    db,
    all: (col) => colMap(col),
    seed: (col, id, doc) => {
      colMap(col).set(id, doc);
    },
    failWrites: (col, times = 1) => {
      failing.set(col, (failing.get(col) ?? 0) + times);
    },
  };
}
