'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Chrome, AlertTriangle, CheckCircle2, Loader2, ShieldCheck, LineChart, Lock } from 'lucide-react';
import Link from 'next/link';
import { type FormEventHandler, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import Image from 'next/image';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';

export default function SignupPage() {
  const router = useRouter();
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const supabaseReady = isSupabaseConfigured();
  const [error, setError] = useState<string | null>(
    !supabaseReady
      ? 'Supabase is not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local to enable signup.'
      : null
  );
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(
    null
  );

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
        router.replace('/dashboard');
        return;
      }
      setIsCheckingSession(false);
    };

    void checkSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        router.replace('/dashboard');
        router.refresh();
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [router, supabaseReady]);

  const handleEmailSignup: FormEventHandler<HTMLFormElement> = async (
    event
  ) => {
    event.preventDefault();
    if (!supabaseReady) {
      setError('Supabase is not configured yet. Add real keys to .env.local to sign up.');
      return;
    }
    setError(null);
    setConfirmationMessage(null);
    setIsSubmitting(true);

    const formData = new FormData(event.currentTarget);
    const firstName = String(formData.get('firstName') ?? '').trim();
    const lastName = String(formData.get('lastName') ?? '').trim();
    const email = String(formData.get('email') ?? '').trim();
    const password = String(formData.get('password') ?? '');
    const fullName = `${firstName} ${lastName}`.trim();

    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      setIsSubmitting(false);
      return;
    }

    try {
      const supabase = createClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/dashboard`,
        },
      });

      if (signUpError) {
        setError(
          signUpError.message ||
          'An unexpected error occurred during signup. Please try again.'
        );
        return;
      }

      if (data.session) {
        router.replace('/dashboard');
        router.refresh();
        return;
      }

      setConfirmationMessage(
        `Account created! Please check ${email} to confirm your email before signing in.`
      );
    } catch {
      setError('An unexpected error occurred during signup. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!supabaseReady) {
      setError('Supabase is not configured yet. Add real keys to .env.local to sign up.');
      return;
    }
    setError(null);
    setIsGoogleLoading(true);
    try {
      const supabase = createClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/dashboard`,
          scopes: 'https://www.googleapis.com/auth/gmail.readonly',
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });
      if (oauthError) {
        setError(oauthError.message || 'Google sign-up failed.');
        setIsGoogleLoading(false);
      }
    } catch {
      setError('Could not start Google sign-up.');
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
            Built for Indian UPI ledgers, recurring bills, and 60-day cash-flow clarity.
          </h2>
          <div className="space-y-4 text-sm text-zinc-400">
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
              <p>Deterministic masking keeps bank accounts, cards, VPAs, and phone numbers private.</p>
            </div>
            <div className="flex items-start gap-3">
              <LineChart className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
              <p>Digital PDF statement checks verify running-balance arithmetic before import.</p>
            </div>
            <div className="flex items-start gap-3">
              <Lock className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
              <p>Every row stays scoped to your account with Postgres row-level security.</p>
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
            <h1 className="text-2xl font-semibold tracking-tight">Create account</h1>
            <p className="text-sm text-muted-foreground">
              Start tracking your INR accounts and recurring payments.
            </p>
          </div>

          <form onSubmit={handleEmailSignup} className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {confirmationMessage && (
              <Alert className="border-emerald-500/50 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription>{confirmationMessage}</AlertDescription>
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
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="firstName">First name</Label>
                <Input
                  id="firstName"
                  name="firstName"
                  autoComplete="given-name"
                  placeholder="Aarav"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lastName">Last name</Label>
                <Input
                  id="lastName"
                  name="lastName"
                  autoComplete="family-name"
                  placeholder="Mehta"
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
                onChange={() => setError(null)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                name="password"
                autoComplete="new-password"
                minLength={6}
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
              Create account
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link href="/login" className="text-foreground underline underline-offset-4 hover:text-primary">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
