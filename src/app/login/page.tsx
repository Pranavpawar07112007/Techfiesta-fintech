'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Chrome, AlertTriangle, Loader2, ShieldCheck, LineChart, Lock } from 'lucide-react';
import Link from 'next/link';
import { type FormEventHandler, Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ForgotPasswordDialog } from '@/components/forgot-password-dialog';
import Image from 'next/image';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';

function getSafeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/dashboard';
  }
  return raw;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = getSafeNextPath(searchParams.get('next'));
  const callbackError = searchParams.get('error');

  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const supabaseReady = isSupabaseConfigured();
  const [error, setError] = useState<string | null>(
    callbackError === 'auth_callback_failed'
      ? 'Authentication callback failed. Please try signing in again.'
      : callbackError === 'supabase_not_configured' || !supabaseReady
        ? 'Supabase is not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local to enable sign-in.'
        : null
  );
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);

  useEffect(() => {
    if (!supabaseReady) {
      setIsCheckingSession(false);
      return;
    }

    const supabase = createClient();
    let isMounted = true;

    const checkSession = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!isMounted) return;
      if (session?.user) {
        router.replace(nextPath);
        return;
      }
      setIsCheckingSession(false);
    };

    void checkSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        router.replace(nextPath);
        router.refresh();
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [router, nextPath, supabaseReady]);

  const handleLogin: FormEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    if (!supabaseReady) {
      setError('Supabase is not configured yet. Add real keys to .env.local to sign in.');
      return;
    }
    setError(null);
    setIsSubmitting(true);

    const formData = new FormData(event.currentTarget);
    const email = String(formData.get('email') ?? '').trim();
    const password = String(formData.get('password') ?? '');

    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInError) {
        setError(signInError.message || 'Invalid email or password.');
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setError('An unexpected error occurred. Please try again later.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!supabaseReady) {
      setError('Supabase is not configured yet. Add real keys to .env.local to sign in.');
      return;
    }
    setError(null);
    setIsGoogleLoading(true);
    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(
        nextPath
      )}`;
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          scopes: 'https://www.googleapis.com/auth/gmail.readonly',
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });
      if (oauthError) {
        setError(oauthError.message || 'Google sign-in failed.');
        setIsGoogleLoading(false);
      }
    } catch {
      setError('Could not start Google sign-in.');
      setIsGoogleLoading(false);
    }
  };

  if (isCheckingSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      <div className="grid min-h-screen w-full lg:grid-cols-2">
        <div
          className="hidden lg:flex flex-col justify-between border-r border-zinc-800 bg-zinc-950 p-10 text-zinc-100"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.035) 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        >
          <div className="flex items-center gap-2.5 font-semibold tracking-tight">
            <Image src="/finsaathi-mark.png" alt="FinSaathi Logo" width={30} height={30} className="object-contain" />
            <span className="text-lg">FinSaathi</span>
          </div>
          <div className="space-y-6 max-w-md">
            <h2 className="text-3xl font-semibold tracking-tight leading-tight">
              Clear INR cash-flow tracking without exposing your banking identity.
            </h2>
            <div className="space-y-4 text-sm text-zinc-400">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
                <p>Account numbers, card digits, UPI IDs, and phone numbers are masked before storage.</p>
              </div>
              <div className="flex items-start gap-3">
                <LineChart className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
                <p>60-day cash-flow projections and recurring bill tracking across Indian bank statements.</p>
              </div>
              <div className="flex items-start gap-3">
                <Lock className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
                <p>Per-user database isolation powered by row-level security.</p>
              </div>
            </div>
          </div>
          <p className="text-xs text-zinc-500">INR &middot; UPI Ledger &middot; Row-Level Security</p>
        </div>

        <div className="flex items-center justify-center bg-background p-6">
          <div className="w-full max-w-sm space-y-6">
            <div className="space-y-1.5 text-center lg:text-left">
              <div className="inline-flex items-center gap-2 lg:hidden mb-2">
                <Image src="/finsaathi-mark.png" alt="FinSaathi Logo" width={28} height={28} className="object-contain" />
                <span className="text-xl font-semibold tracking-tight">FinSaathi</span>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
              <p className="text-sm text-muted-foreground">
                Sign in to access your masked ledger and forecasts.
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button
                variant="outline"
                className="w-full"
                type="button"
                disabled={isGoogleLoading || isSubmitting}
                onClick={handleGoogleSignIn}
              >
                {isGoogleLoading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Chrome className="mr-2 h-4 w-4" />
                )}
                Continue with Google
              </Button>
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-background px-2 text-muted-foreground">
                    Or email
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                  onChange={() => setError(null)}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  <Button
                    type="button"
                    variant="link"
                    className="px-0 h-auto text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => setIsForgotPasswordOpen(true)}
                  >
                    Forgot password?
                  </Button>
                </div>
                <Input
                  id="password"
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                  onChange={() => setError(null)}
                />
              </div>
              <Button
                className="w-full"
                type="submit"
                disabled={isSubmitting || isGoogleLoading}
              >
                {isSubmitting && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Sign in
              </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground">
              Don&apos;t have an account?{' '}
              <Link href="/signup" className="text-foreground underline underline-offset-4 hover:text-primary">
                Create one
              </Link>
            </p>
          </div>
        </div>
      </div>
      <ForgotPasswordDialog
        isOpen={isForgotPasswordOpen}
        setIsOpen={setIsForgotPasswordOpen}
      />
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
