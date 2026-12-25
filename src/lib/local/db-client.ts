'use client';

export interface LocalDbHandle {
  __localDb: true;
}

export const LOCAL_DB_HANDLE: LocalDbHandle = { __localDb: true };

export interface LocalDocRef {
  __kind: 'doc';
  path: string;
  id: string;
}

export interface LocalCollectionRef {
  __kind: 'collection';
  path: string;
}

export interface QueryConstraintSpec {
  type: 'where' | 'orderBy' | 'limit';
  field?: string;
  op?: string;
  value?: unknown;
  direction?: 'asc' | 'desc';
  limitCount?: number;
}

export interface LocalQuery {
  __kind: 'query';
  path: string;
  constraints: QueryConstraintSpec[];
}

export type LocalCollectionOrQuery = LocalCollectionRef | LocalQuery;

// --- Event Bus for Reactive Hooks ---
const DB_CHANGE_EVENT = 'finsaathi:local-db-change';

export function notifyLocalDbChange(paths: string[]) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DB_CHANGE_EVENT, { detail: { paths } }));
  }
}

export function subscribeLocalDbChange(callback: (paths: string[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ paths: string[] }>;
    callback(custom.detail?.paths ?? []);
  };
  window.addEventListener(DB_CHANGE_EVENT, handler);
  return () => window.removeEventListener(DB_CHANGE_EVENT, handler);
}

// --- Path Builders ---

function joinPath(base: string | LocalDbHandle | LocalDocRef | LocalCollectionRef, ...segments: string[]): string {
  const parts: string[] = [];
  if (typeof base === 'string') {
    parts.push(base);
  } else if ('path' in base) {
    parts.push(base.path);
  }
  parts.push(...segments);
  return parts
    .join('/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/');
}

export function doc(
  base: LocalDbHandle | LocalCollectionRef | LocalDocRef,
  ...pathSegments: string[]
): LocalDocRef {
  // Support doc(collectionRef) with no ID -> generate a client-side ID
  if (pathSegments.length === 0 && '__kind' in base && base.__kind === 'collection') {
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
        : Math.random().toString(36).slice(2, 14);
    const full = `${base.path}/${id}`;
    return { __kind: 'doc', path: full, id };
  }
  const full = joinPath(base, ...pathSegments);
  const segs = full.split('/');
  return { __kind: 'doc', path: full, id: segs[segs.length - 1] };
}

export function collection(
  base: LocalDbHandle | LocalDocRef,
  ...pathSegments: string[]
): LocalCollectionRef {
  const full = joinPath(base, ...pathSegments);
  return { __kind: 'collection', path: full };
}

export function where(field: string, op: string, value: unknown): QueryConstraintSpec {
  return { type: 'where', field, op, value };
}

export function orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): QueryConstraintSpec {
  return { type: 'orderBy', field, direction };
}

export function limit(limitCount: number): QueryConstraintSpec {
  return { type: 'limit', limitCount };
}

export function query(
  target: LocalCollectionOrQuery,
  ...constraints: QueryConstraintSpec[]
): LocalQuery {
  const existing = target.__kind === 'query' ? target.constraints : [];
  return {
    __kind: 'query',
    path: target.path,
    constraints: [...existing, ...constraints],
  };
}

export function increment(value: number) {
  return { __op: 'increment', value };
}

export function serverTimestamp() {
  return { __op: 'serverTimestamp' };
}

export const Timestamp = {
  now: () => new Date().toISOString(),
  fromDate: (date: Date) => date.toISOString(),
};

// --- CRUD Operations ---

async function callDbApi<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/db', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Local DB request failed (${res.status})`);
  }
  return res.json();
}

export async function getDoc<T = any>(docRef: LocalDocRef) {
  const res = await callDbApi<{ id: string; exists: boolean; data: T | null }>({
    op: 'getDoc',
    path: docRef.path,
  });
  return {
    id: res.id,
    exists: () => res.exists,
    data: () => res.data ?? undefined,
  };
}

export async function getDocs<T = any>(target: LocalCollectionOrQuery) {
  const constraints = target.__kind === 'query' ? target.constraints : [];
  const res = await callDbApi<{ docs: Array<T & { id: string }> }>({
    op: 'getDocs',
    path: target.path,
    constraints,
  });
  const docs = res.docs.map((d) => ({
    id: d.id,
    data: () => d,
    exists: () => true,
  }));
  return {
    empty: docs.length === 0,
    size: docs.length,
    docs,
    forEach: (callback: (doc: (typeof docs)[number]) => void) => {
      docs.forEach(callback);
    },
  };
}

export async function setDoc(
  docRef: LocalDocRef,
  data: Record<string, any>,
  options?: { merge?: boolean }
) {
  await callDbApi({ op: 'setDoc', path: docRef.path, data, options });
  notifyLocalDbChange([docRef.path]);
}

export async function updateDoc(docRef: LocalDocRef, data: Record<string, any>) {
  await callDbApi({ op: 'updateDoc', path: docRef.path, data });
  notifyLocalDbChange([docRef.path]);
}

export async function deleteDoc(docRef: LocalDocRef) {
  await callDbApi({ op: 'deleteDoc', path: docRef.path });
  notifyLocalDbChange([docRef.path]);
}

export async function addDoc(colRef: LocalCollectionRef, data: Record<string, any>) {
  const res = await callDbApi<{ id: string; data: Record<string, any> }>({
    op: 'addDoc',
    path: colRef.path,
    data,
  });
  const createdRef = doc(colRef, res.id);
  notifyLocalDbChange([colRef.path, createdRef.path]);
  return createdRef;
}

export function writeBatch(_db?: LocalDbHandle) {
  const operations: Array<{
    op: 'set' | 'update' | 'delete';
    path: string;
    data?: Record<string, any>;
    options?: { merge?: boolean };
  }> = [];

  return {
    set(docRef: LocalDocRef, data: Record<string, any>, options?: { merge?: boolean }) {
      operations.push({ op: 'set', path: docRef.path, data, options });
      return this;
    },
    update(docRef: LocalDocRef, data: Record<string, any>) {
      operations.push({ op: 'update', path: docRef.path, data });
      return this;
    },
    delete(docRef: LocalDocRef) {
      operations.push({ op: 'delete', path: docRef.path });
      return this;
    },
    async commit() {
      if (operations.length === 0) return;
      await callDbApi({ op: 'batch', operations });
      notifyLocalDbChange(operations.map((o) => o.path));
    },
  };
}
