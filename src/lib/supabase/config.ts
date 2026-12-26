function isValidHttpUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('<') || trimmed.includes('>')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getSupabaseConfig(): { url: string; key: string } | null {
  // Literal property accesses are required so Next.js inlines NEXT_PUBLIC_* vars.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!isValidHttpUrl(url)) return null;
  if (!key || key.includes('<') || key.includes('>')) return null;

  return { url: url.trim(), key };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}
