import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

export interface LocalAuthUser {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

export interface LocalDbSchema {
  authUsers: Record<string, LocalAuthUser>;
  sessions: Record<string, { uid: string; createdAt: string }>;
  // Hierarchical collections stored by collection path, e.g.:
  // "achievements": { "first-transaction": { ... } }
  // "users/{uid}/transactions": { "{docId}": { ... } }
  collections: Record<string, Record<string, Record<string, unknown>>>;
}

const DEFAULT_ACHIEVEMENTS: Record<string, Record<string, unknown>> = {
  'first-transaction': {
    id: 'first-transaction',
    name: 'First Transaction',
    description: 'Record your first income or expense.',
    points: 10,
    icon: 'DollarSign',
  },
  'budget-setter': {
    id: 'budget-setter',
    name: 'Budget Setter',
    description: 'Create your first monthly budget.',
    points: 20,
    icon: 'Target',
  },
  'goal-getter': {
    id: 'goal-getter',
    name: 'Goal Getter',
    description: 'Create your first savings goal.',
    points: 20,
    icon: 'Flag',
  },
  'investment-starter': {
    id: 'investment-starter',
    name: 'Investment Starter',
    description: 'Add your first investment to your portfolio.',
    points: 30,
    icon: 'TrendingUp',
  },
  'savvy-saver': {
    id: 'savvy-saver',
    name: 'Savvy Saver',
    description: 'Add funds to a savings goal for the first time.',
    points: 15,
    icon: 'PiggyBank',
  },
  'budget-champion': {
    id: 'budget-champion',
    name: 'Budget Champion',
    description: 'Stay within your budget for a full month.',
    points: 50,
    icon: 'Trophy',
  },
};

const EMPTY_DB: LocalDbSchema = {
  authUsers: {},
  sessions: {},
  collections: {
    achievements: DEFAULT_ACHIEVEMENTS,
  },
};

// Simple in-process write queue so concurrent API calls never corrupt db.json
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

async function ensureDbFile(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    await fs.writeFile(DB_FILE, JSON.stringify(EMPTY_DB, null, 2), 'utf-8');
  }
}

export async function readDb(): Promise<LocalDbSchema> {
  await ensureDbFile();
  const raw = await fs.readFile(DB_FILE, 'utf-8');
  try {
    const parsed = JSON.parse(raw) as Partial<LocalDbSchema>;
    return {
      authUsers: parsed.authUsers ?? {},
      sessions: parsed.sessions ?? {},
      collections: {
        achievements: DEFAULT_ACHIEVEMENTS,
        ...(parsed.collections ?? {}),
      },
    };
  } catch {
    return structuredClone(EMPTY_DB);
  }
}

export async function mutateDb<T>(
  mutator: (db: LocalDbSchema) => T | Promise<T>
): Promise<T> {
  return enqueue(async () => {
    const db = await readDb();
    const result = await mutator(db);
    await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
    return result;
  });
}

export function generateId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash, salt: usedSalt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(hash, 'hex'));
}

// --- Path & Document Helpers ---

export function splitDocPath(docPath: string): { collectionPath: string; docId: string } {
  const clean = docPath.replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length < 2 || parts.length % 2 !== 0) {
    throw new Error(`Invalid document path: "${docPath}"`);
  }
  const docId = parts.pop()!;
  return { collectionPath: parts.join('/'), docId };
}

export function cleanCollectionPath(colPath: string): string {
  const clean = colPath.replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length % 2 === 0) {
    throw new Error(`Invalid collection path: "${colPath}"`);
  }
  return clean;
}

/**
 * Applies special field transforms like { __op: 'increment', value: N }
 * or { __op: 'serverTimestamp' } into plain JSON values.
 */
function applyFieldTransforms(
  existing: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(incoming)) {
    if (val && typeof val === 'object' && !Array.isArray(val) && '__op' in val) {
      const opObj = val as { __op: string; value?: number };
      if (opObj.__op === 'increment') {
        const current = typeof existing?.[key] === 'number' ? (existing[key] as number) : 0;
        result[key] = current + (opObj.value ?? 0);
        continue;
      }
      if (opObj.__op === 'serverTimestamp') {
        result[key] = new Date().toISOString();
        continue;
      }
    }
    result[key] = val;
  }
  return result;
}

export function setDocInDb(
  db: LocalDbSchema,
  docPath: string,
  data: Record<string, unknown>,
  options?: { merge?: boolean }
): Record<string, unknown> {
  const { collectionPath, docId } = splitDocPath(docPath);
  if (!db.collections[collectionPath]) {
    db.collections[collectionPath] = {};
  }
  const existing = db.collections[collectionPath][docId];
  const transformed = applyFieldTransforms(existing, data);
  const next = options?.merge && existing ? { ...existing, ...transformed } : { ...transformed };
  if (!next.id) {
    next.id = docId;
  }
  db.collections[collectionPath][docId] = next;
  return next;
}

export function updateDocInDb(
  db: LocalDbSchema,
  docPath: string,
  data: Record<string, unknown>
): Record<string, unknown> {
  const { collectionPath, docId } = splitDocPath(docPath);
  if (!db.collections[collectionPath]) {
    db.collections[collectionPath] = {};
  }
  const existing = db.collections[collectionPath][docId] ?? {};
  const transformed = applyFieldTransforms(existing, data);
  const next = { ...existing, ...transformed, id: existing.id ?? docId };
  db.collections[collectionPath][docId] = next;
  return next;
}

export function deleteDocInDb(db: LocalDbSchema, docPath: string): void {
  const { collectionPath, docId } = splitDocPath(docPath);
  if (db.collections[collectionPath]) {
    delete db.collections[collectionPath][docId];
  }
}

export function addDocInDb(
  db: LocalDbSchema,
  colPath: string,
  data: Record<string, unknown>
): { id: string; data: Record<string, unknown> } {
  const collectionPath = cleanCollectionPath(colPath);
  if (!db.collections[collectionPath]) {
    db.collections[collectionPath] = {};
  }
  const id = typeof data.id === 'string' && data.id ? data.id : generateId();
  const transformed = applyFieldTransforms(undefined, data);
  const next = { ...transformed, id };
  db.collections[collectionPath][id] = next;
  return { id, data: next };
}

export function getDocFromDb(
  db: LocalDbSchema,
  docPath: string
): { id: string; exists: boolean; data: Record<string, unknown> | null } {
  const { collectionPath, docId } = splitDocPath(docPath);
  const docData = db.collections[collectionPath]?.[docId] ?? null;
  return {
    id: docId,
    exists: docData !== null,
    data: docData,
  };
}

export interface QueryConstraintSpec {
  type: 'where' | 'orderBy' | 'limit';
  field?: string;
  op?: string;
  value?: unknown;
  direction?: 'asc' | 'desc';
  limitCount?: number;
}

export function queryCollectionFromDb(
  db: LocalDbSchema,
  colPath: string,
  constraints: QueryConstraintSpec[] = []
): Array<Record<string, unknown> & { id: string }> {
  const collectionPath = cleanCollectionPath(colPath);
  const col = db.collections[collectionPath] ?? {};
  let items = Object.entries(col).map(([id, docData]) => ({
    ...docData,
    id: (docData.id as string) || id,
  }));

  for (const c of constraints) {
    if (c.type === 'where' && c.field) {
      items = items.filter((item) => {
        const fieldVal = (item as Record<string, unknown>)[c.field!];
        switch (c.op) {
          case '==':
            return fieldVal === c.value;
          case '!=':
            return fieldVal !== c.value;
          case '>':
            return (fieldVal as number | string) > (c.value as number | string);
          case '>=':
            return (fieldVal as number | string) >= (c.value as number | string);
          case '<':
            return (fieldVal as number | string) < (c.value as number | string);
          case '<=':
            return (fieldVal as number | string) <= (c.value as number | string);
          case 'in':
            return Array.isArray(c.value) && c.value.includes(fieldVal);
          case 'array-contains':
            return Array.isArray(fieldVal) && fieldVal.includes(c.value);
          default:
            return true;
        }
      });
    } else if (c.type === 'orderBy' && c.field) {
      const dir = c.direction === 'desc' ? -1 : 1;
      items.sort((a, b) => {
        const av = (a as Record<string, unknown>)[c.field!];
        const bv = (b as Record<string, unknown>)[c.field!];
        if (av === bv) return 0;
        if (av === undefined || av === null) return 1;
        if (bv === undefined || bv === null) return -1;
        return av < bv ? -1 * dir : 1 * dir;
      });
    } else if (c.type === 'limit' && typeof c.limitCount === 'number') {
      items = items.slice(0, c.limitCount);
    }
  }

  return items;
}
