'use client';

export interface LocalUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface LocalAuthHandle {
  currentUser: LocalUser | null;
  signOut: () => Promise<void>;
}

const AUTH_CHANGE_EVENT = 'finsaathi:local-auth-change';

export function notifyAuthChange(user: LocalUser | null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: { user } }));
  }
}

export function subscribeAuthChange(cb: (user: LocalUser | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ user: LocalUser | null }>;
    cb(custom.detail?.user ?? null);
  };
  window.addEventListener(AUTH_CHANGE_EVENT, handler);
  return () => window.removeEventListener(AUTH_CHANGE_EVENT, handler);
}

async function postAuth<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || 'Authentication error') as Error & { code?: string };
    err.code = data.code || 'auth/unknown';
    throw err;
  }
  return data as T;
}

export async function initiateEmailSignUp(
  _auth: LocalAuthHandle | null,
  email: string,
  password: string,
  displayName?: string
): Promise<{ user: LocalUser }> {
  const res = await postAuth<{ user: LocalUser }>({
    action: 'signup',
    email,
    password,
    displayName,
  });
  notifyAuthChange(res.user);
  return res;
}

export async function initiateEmailSignIn(
  _auth: LocalAuthHandle | null,
  email: string,
  password: string
): Promise<{ user: LocalUser }> {
  const res = await postAuth<{ user: LocalUser }>({
    action: 'login',
    email,
    password,
  });
  notifyAuthChange(res.user);
  return res;
}

export async function signOutLocalUser(): Promise<void> {
  await postAuth({ action: 'logout' });
  notifyAuthChange(null);
}

export async function changeLocalPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  await postAuth({
    action: 'change-password',
    currentPassword,
    newPassword,
  });
}

export async function resetLocalPassword(
  email: string,
  newPassword?: string
): Promise<void> {
  await postAuth({
    action: 'reset-password',
    email,
    newPassword,
  });
}

export async function deleteLocalAccount(password: string): Promise<void> {
  await postAuth({
    action: 'delete-account',
    password,
  });
  notifyAuthChange(null);
}
