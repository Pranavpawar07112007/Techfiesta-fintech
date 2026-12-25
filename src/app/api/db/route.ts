import { NextRequest, NextResponse } from 'next/server';
import {
  addDocInDb,
  deleteDocInDb,
  getDocFromDb,
  mutateDb,
  queryCollectionFromDb,
  readDb,
  setDocInDb,
  updateDocInDb,
  type QueryConstraintSpec,
} from '@/lib/local-db';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { op } = body as { op: string };

    if (op === 'getDoc') {
      const db = await readDb();
      const docResult = getDocFromDb(db, body.path);
      return NextResponse.json(docResult);
    }

    if (op === 'getDocs') {
      const db = await readDb();
      const docs = queryCollectionFromDb(
        db,
        body.path,
        (body.constraints as QueryConstraintSpec[]) ?? []
      );
      return NextResponse.json({ docs });
    }

    if (op === 'setDoc') {
      const data = await mutateDb((db) =>
        setDocInDb(db, body.path, body.data ?? {}, body.options)
      );
      return NextResponse.json({ data });
    }

    if (op === 'updateDoc') {
      const data = await mutateDb((db) =>
        updateDocInDb(db, body.path, body.data ?? {})
      );
      return NextResponse.json({ data });
    }

    if (op === 'deleteDoc') {
      await mutateDb((db) => {
        deleteDocInDb(db, body.path);
      });
      return NextResponse.json({ ok: true });
    }

    if (op === 'addDoc') {
      const created = await mutateDb((db) =>
        addDocInDb(db, body.path, body.data ?? {})
      );
      return NextResponse.json(created);
    }

    if (op === 'batch') {
      const ops = (body.operations as Array<{
        op: 'set' | 'update' | 'delete';
        path: string;
        data?: Record<string, unknown>;
        options?: { merge?: boolean };
      }>) ?? [];

      await mutateDb((db) => {
        for (const item of ops) {
          if (item.op === 'set') {
            setDocInDb(db, item.path, item.data ?? {}, item.options);
          } else if (item.op === 'update') {
            updateDocInDb(db, item.path, item.data ?? {});
          } else if (item.op === 'delete') {
            deleteDocInDb(db, item.path);
          }
        }
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: `Unsupported op: ${op}` }, { status: 400 });
  } catch (error) {
    console.error('Local DB API error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Database error' },
      { status: 500 }
    );
  }
}
