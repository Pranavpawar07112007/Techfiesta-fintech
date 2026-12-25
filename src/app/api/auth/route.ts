import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import {
  generateId,
  hashPassword,
  mutateDb,
  readDb,
  verifyPassword,
} from '@/lib/local-db';

const SESSION_COOKIE = 'finsaathi_session';

function toClientUser(u: {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
}) {
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
  };
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ user: null });
  }
  const db = await readDb();
  const session = db.sessions[token];
  if (!session) {
    return NextResponse.json({ user: null });
  }
  const authUser = db.authUsers[session.uid];
  if (!authUser) {
    return NextResponse.json({ user: null });
  }
  return NextResponse.json({ user: toClientUser(authUser) });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { action } = body as { action: string };

  if (action === 'signup') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const displayName = body.displayName ? String(body.displayName) : null;

    if (!email || !password) {
      return NextResponse.json(
        { code: 'auth/invalid-argument', message: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const result = await mutateDb((db) => {
      const existing = Object.values(db.authUsers).find(
        (u) => u.email.toLowerCase() === email
      );
      if (existing) {
        return { error: 'auth/email-already-in-use' as const };
      }

      const uid = generateId();
      const { hash, salt } = hashPassword(password);
      const newUser = {
        uid,
        email,
        displayName,
        photoURL: null,
        passwordHash: hash,
        salt,
        createdAt: new Date().toISOString(),
      };
      db.authUsers[uid] = newUser;

      const token = crypto.randomBytes(32).toString('hex');
      db.sessions[token] = { uid, createdAt: new Date().toISOString() };

      return { user: toClientUser(newUser), token };
    });

    if ('error' in result) {
      return NextResponse.json(
        { code: result.error, message: 'This email is already in use.' },
        { status: 409 }
      );
    }

    const res = NextResponse.json({ user: result.user });
    res.cookies.set(SESSION_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  }

  if (action === 'login') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    const result = await mutateDb((db) => {
      const user = Object.values(db.authUsers).find(
        (u) => u.email.toLowerCase() === email
      );
      if (!user || !verifyPassword(password, user.passwordHash, user.salt)) {
        return { error: 'auth/invalid-credential' as const };
      }
      const token = crypto.randomBytes(32).toString('hex');
      db.sessions[token] = { uid: user.uid, createdAt: new Date().toISOString() };
      return { user: toClientUser(user), token };
    });

    if ('error' in result) {
      return NextResponse.json(
        { code: result.error, message: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    const res = NextResponse.json({ user: result.user });
    res.cookies.set(SESSION_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  }

  if (action === 'logout') {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (token) {
      await mutateDb((db) => {
        delete db.sessions[token];
      });
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }

  if (action === 'change-password') {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (!token) {
      return NextResponse.json(
        { code: 'auth/requires-recent-login', message: 'Not authenticated.' },
        { status: 401 }
      );
    }
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');

    const result = await mutateDb((db) => {
      const session = db.sessions[token];
      if (!session) return { error: 'auth/requires-recent-login' as const };
      const user = db.authUsers[session.uid];
      if (!user) return { error: 'auth/user-not-found' as const };
      if (!verifyPassword(currentPassword, user.passwordHash, user.salt)) {
        return { error: 'auth/wrong-password' as const };
      }
      const { hash, salt } = hashPassword(newPassword);
      user.passwordHash = hash;
      user.salt = salt;
      return { ok: true };
    });

    if ('error' in result) {
      return NextResponse.json(
        { code: result.error, message: 'Current password is incorrect.' },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'reset-password') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const newPassword = body.newPassword ? String(body.newPassword) : '';
    if (!email) {
      return NextResponse.json(
        { code: 'auth/invalid-email', message: 'Email is required.' },
        { status: 400 }
      );
    }
    if (!newPassword) {
      // Just verify if user exists for local reset flow
      const db = await readDb();
      const exists = Object.values(db.authUsers).some(
        (u) => u.email.toLowerCase() === email
      );
      if (!exists) {
        return NextResponse.json(
          { code: 'auth/user-not-found', message: 'No local account found with that email.' },
          { status: 404 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    const result = await mutateDb((db) => {
      const user = Object.values(db.authUsers).find(
        (u) => u.email.toLowerCase() === email
      );
      if (!user) return { error: 'auth/user-not-found' as const };
      const { hash, salt } = hashPassword(newPassword);
      user.passwordHash = hash;
      user.salt = salt;
      return { ok: true };
    });

    if ('error' in result) {
      return NextResponse.json(
        { code: result.error, message: 'No local account found with that email.' },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'delete-account') {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (!token) {
      return NextResponse.json(
        { code: 'auth/requires-recent-login', message: 'Not authenticated.' },
        { status: 401 }
      );
    }
    const password = String(body.password ?? '');

    const result = await mutateDb((db) => {
      const session = db.sessions[token];
      if (!session) return { error: 'auth/requires-recent-login' as const };
      const uid = session.uid;
      const user = db.authUsers[uid];
      if (!user) return { error: 'auth/user-not-found' as const };
      if (!verifyPassword(password, user.passwordHash, user.salt)) {
        return { error: 'auth/wrong-password' as const };
      }

      // Remove user's collections
      const prefix = `users/${uid}/`;
      for (const key of Object.keys(db.collections)) {
        if (key === `users/${uid}` || key.startsWith(prefix)) {
          delete db.collections[key];
        }
      }
      // Remove sessions for user
      for (const [sTok, sVal] of Object.entries(db.sessions)) {
        if (sVal.uid === uid) {
          delete db.sessions[sTok];
        }
      }
      delete db.authUsers[uid];
      return { ok: true };
    });

    if ('error' in result) {
      return NextResponse.json(
        { code: result.error, message: 'Incorrect password.' },
        { status: 400 }
      );
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }

  return NextResponse.json({ message: 'Unknown action' }, { status: 400 });
}
