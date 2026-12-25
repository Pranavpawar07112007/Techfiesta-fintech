'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Wallet,
  PiggyBank,
  CreditCard,
  Landmark,
  PlusCircle,
  Trash2,
  Pencil,
  Copy,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  AlertTriangle,
  Database,
  Save,
} from 'lucide-react';
import Link from 'next/link';
import { LinkAccountDialog } from '@/components/link-account-dialog';
import { EditAccountDialog } from '@/components/accounts/edit-account-dialog';
import { AnimatedSection } from '@/components/animated-section';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { apiGet, apiPatch, apiPost } from '@/lib/api-client';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/hooks/use-toast';
import {
  formatINR,
  type AccountRow,
  type AccountsApiResponse,
  type GmailSyncResponse,
  type ProfileRow,
  type RebitDemoResponse,
  type SmsWebhookResponse,
} from '@/lib/supabase/types';

export type Account = AccountRow;

const ACCOUNT_ICONS: Record<string, React.ElementType> = {
  checking: Wallet,
  savings: PiggyBank,
  credit: CreditCard,
  wallet: Wallet,
  default: Landmark,
};

function getWebhookUrl(): string {
  const base = process.env.NEXT_PUBLIC_FASTAPI_URL?.trim();
  if (!base) return '';
  return `${base.replace(/\/+$/, '')}/api/v1/ingest/sms-webhook`;
}

export default function AccountsPage() {
  const { toast } = useToast();
  const {
    data: accounts,
    isLoading: isLoadingAccounts,
    error: accountsError,
    refresh: refreshAccounts,
  } = useRealtimeTable<AccountRow>('accounts', {
    column: 'updated_at',
    ascending: false,
  });

  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<AccountRow | null>(null);
  const [accountToDelete, setAccountToDelete] = useState<AccountRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Profile / buffer config state
  const [liquidityBuffer, setLiquidityBuffer] = useState('15000');
  const [monthlyIncome, setMonthlyIncome] = useState('');
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileWarning, setProfileWarning] = useState<string | null>(null);

  // Copy states
  const [copiedField, setCopiedField] = useState<'url' | 'secret' | null>(null);

  // ReBIT AA sandbox state
  const [isRunningRebit, setIsRunningRebit] = useState(false);
  const [rebitResult, setRebitResult] = useState<RebitDemoResponse | null>(null);

  // Gmail sync state
  const [gmailAccessToken, setGmailAccessToken] = useState('');
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [gmailResult, setGmailResult] = useState<GmailSyncResponse | null>(null);

  // SMS webhook test state
  const [isSendingTestSms, setIsSendingTestSms] = useState(false);
  const [smsResult, setSmsResult] = useState<SmsWebhookResponse | null>(null);

  const webhookUrl = getWebhookUrl();

  const loadProfileAndToken = useCallback(async () => {
    setProfileWarning(null);
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.provider_token) {
      setGmailAccessToken(session.provider_token);
    }

    try {
      const apiRes = await apiGet<AccountsApiResponse>('/api/v1/accounts');
      setLiquidityBuffer(String(apiRes.profile.liquidity_buffer_target ?? 15000));
      setMonthlyIncome(
        apiRes.profile.monthly_income_estimate != null
          ? String(apiRes.profile.monthly_income_estimate)
          : ''
      );
      setWebhookSecret(apiRes.profile.webhook_secret ?? null);
      return;
    } catch (err) {
      setProfileWarning(
        err instanceof Error
          ? `Backend API unavailable (${err.message}). Loaded profile from Supabase directly.`
          : 'Backend API unavailable. Loaded profile from Supabase directly.'
      );
    }

    if (!session?.user) return;
    const { data: profile } = await supabase
      .from('profiles')
      .select(
        'liquidity_buffer_target, monthly_income_estimate, webhook_secret'
      )
      .eq('id', session.user.id)
      .maybeSingle<
        Pick<
          ProfileRow,
          'liquidity_buffer_target' | 'monthly_income_estimate' | 'webhook_secret'
        >
      >();

    if (profile) {
      setLiquidityBuffer(String(profile.liquidity_buffer_target ?? 15000));
      setMonthlyIncome(
        profile.monthly_income_estimate != null
          ? String(profile.monthly_income_estimate)
          : ''
      );
      setWebhookSecret(profile.webhook_secret ?? null);
    }
  }, []);

  useEffect(() => {
    void loadProfileAndToken();
  }, [loadProfileAndToken]);

  const handleCopy = async (text: string, field: 'url' | 'secret') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
      toast({
        title: 'Copied',
        description:
          field === 'url'
            ? 'Webhook URL copied to clipboard.'
            : 'Webhook secret copied to clipboard.',
      });
    } catch {
      toast({
        variant: 'destructive',
        title: 'Copy Failed',
        description: 'Could not access clipboard. Copy the value manually.',
      });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBuffer = Number(liquidityBuffer);
    const parsedIncome = monthlyIncome.trim() === '' ? null : Number(monthlyIncome);

    if (!Number.isFinite(parsedBuffer) || parsedBuffer < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid Buffer',
        description: 'Liquidity buffer must be a non-negative INR amount.',
      });
      return;
    }

    if (
      parsedIncome !== null &&
      (!Number.isFinite(parsedIncome) || parsedIncome < 0)
    ) {
      toast({
        variant: 'destructive',
        title: 'Invalid Income',
        description: 'Monthly income estimate must be a non-negative INR amount.',
      });
      return;
    }

    setIsSavingProfile(true);
    try {
      await apiPatch('/api/v1/accounts/profile', {
        liquidity_buffer_target: parsedBuffer,
        monthly_income_estimate: parsedIncome,
      });
      toast({
        title: 'Profile Updated',
        description: `Liquidity buffer set to ${formatINR(parsedBuffer, 0)}.`,
      });
      setProfileWarning(null);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Update Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not save liquidity buffer settings.',
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleConnectRebit = async () => {
    setIsRunningRebit(true);
    setRebitResult(null);
    try {
      const result = await apiPost<RebitDemoResponse>(
        '/api/v1/ingest/rebit-demo',
        { persona: 'salaried_in_drift' }
      );
      setRebitResult(result);
      await refreshAccounts();
      toast({
        title: 'ReBIT v2.0 Sandbox Connected',
        description: `Loaded ${result.inserted_txns} transactions and detected ${result.recurring_detected} recurring bills.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'ReBIT Sync Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Failed to seed ReBIT AA demo data.',
      });
    } finally {
      setIsRunningRebit(false);
    }
  };

  const handleConnectGmailOAuth = async () => {
    setIsConnectingGmail(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          scopes: 'https://www.googleapis.com/auth/gmail.readonly',
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
          redirectTo: `${window.location.origin}/auth/callback?next=/accounts`,
        },
      });
      if (error) {
        throw error;
      }
    } catch (err) {
      setIsConnectingGmail(false);
      toast({
        variant: 'destructive',
        title: 'Gmail OAuth Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Ensure Google OAuth is configured in Supabase Auth.',
      });
    }
  };

  const handleSyncGmail = async () => {
    const token = gmailAccessToken.trim();
    if (!token) {
      toast({
        variant: 'destructive',
        title: 'Gmail Token Required',
        description:
          'Connect Gmail via Google OAuth or paste a Testing-mode access token first.',
      });
      return;
    }

    setIsSyncingGmail(true);
    setGmailResult(null);
    try {
      const result = await apiPost<GmailSyncResponse>(
        '/api/v1/ingest/gmail-sync',
        {
          gmail_access_token: token,
          max_messages: 50,
        }
      );
      setGmailResult(result);
      toast({
        title: 'Gmail Bank Alerts Synced',
        description: `Synced ${result.synced_count} alert(s), skipped ${result.duplicates_skipped} duplicate(s).`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Gmail Sync Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not sync Gmail bank alerts.',
      });
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleSendTestSms = async () => {
    if (!webhookUrl) {
      toast({
        variant: 'destructive',
        title: 'Missing Backend URL',
        description:
          'Set NEXT_PUBLIC_FASTAPI_URL in .env.local to test the live SMS webhook.',
      });
      return;
    }
    if (!webhookSecret) {
      toast({
        variant: 'destructive',
        title: 'Missing Webhook Secret',
        description:
          'Your profile does not have a webhook secret yet. Ensure schema.sql is applied.',
      });
      return;
    }

    setIsSendingTestSms(true);
    setSmsResult(null);
    try {
      const uniqueRef = `6359${String(Date.now()).slice(-8)}`;
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Secret': webhookSecret,
        },
        body: JSON.stringify({
          sender: 'VK-HDFCBK',
          body: `Rs.450.00 debited from A/c XX1234 via UPI to VPA swiggy@icici Ref ${uniqueRef}. Not you? Call 9876543210.`,
          received_at: new Date().toISOString(),
        }),
      });

      const body = (await response.json()) as
        | SmsWebhookResponse
        | { detail?: string };
      if (!response.ok) {
        throw new Error(
          'detail' in body && typeof body.detail === 'string'
            ? body.detail
            : `Webhook returned HTTP ${response.status}`
        );
      }

      const result = body as SmsWebhookResponse;
      setSmsResult(result);
      toast({
        title:
          result.status === 'duplicate'
            ? 'Duplicate SMS Skipped'
            : 'Live SMS Ingested via Webhook',
        description: `${result.category} — open Transactions to see it live via Realtime.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Webhook Test Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not reach the SMS webhook endpoint.',
      });
    } finally {
      setIsSendingTestSms(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!accountToDelete) return;
    setIsDeleting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('accounts')
        .delete()
        .eq('id', accountToDelete.id);
      if (error) throw error;
      toast({
        title: 'Account Deleted',
        description: `Removed "${accountToDelete.name}".`,
      });
      setAccountToDelete(null);
      await refreshAccounts();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Delete Failed',
        description:
          err instanceof Error ? err.message : 'Could not delete account.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const totalBalance = accounts.reduce(
    (sum, acc) => sum + (Number.isFinite(Number(acc.balance)) ? Number(acc.balance) : 0),
    0
  );

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-8">
        {profileWarning && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Backend Notice</AlertTitle>
            <AlertDescription>{profileWarning}</AlertDescription>
          </Alert>
        )}

        {/* Zero-License Ingestion Hub */}
        <AnimatedSection>
          <div className="space-y-2 mb-4">
            <h1 className="text-2xl font-bold tracking-tight">
              Accounts &amp; Zero-License Sync Hub
            </h1>
            <p className="text-sm text-muted-foreground">
              Built for India&apos;s Jan 2027 sub-₹500 UPI SMS alert cutoff —
              combine ReBIT AA v2.0 schema, Gmail bank alerts, and live Android
              SMS webhooks with deterministic PII scrubbing.
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Card 1: ReBIT AA v2.0 Sandbox */}
            <Card className="flex flex-col">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Database className="h-5 w-5 text-primary" />
                  Connect Account Aggregator
                </CardTitle>
                <CardDescription>
                  ReBIT AA v2.0.0 Sandbox — seeds a 180-day salaried Indian
                  INR/UPI ledger with 7 recurring bills and Day-120 lifestyle
                  creep.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 space-y-3">
                {rebitResult && (
                  <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-3 text-sm space-y-1">
                    <p className="font-medium text-emerald-700 dark:text-emerald-400">
                      Sandbox ledger synced!
                    </p>
                    <p className="text-muted-foreground">
                      Inserted <strong>{rebitResult.inserted_txns}</strong>{' '}
                      transactions &bull; Detected{' '}
                      <strong>{rebitResult.recurring_detected}</strong>{' '}
                      recurring bills
                      {typeof rebitResult.health_score === 'number'
                        ? ` • Health Score ${rebitResult.health_score.toFixed(1)}`
                        : ''}
                    </p>
                  </div>
                )}
              </CardContent>
              <CardFooter>
                <Button
                  className="w-full"
                  onClick={() => void handleConnectRebit()}
                  disabled={isRunningRebit}
                >
                  {isRunningRebit ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-2 h-4 w-4" />
                  )}
                  Connect Account Aggregator (ReBIT v2.0)
                </Button>
              </CardFooter>
            </Card>

            {/* Card 2: Gmail Bank Alerts */}
            <Card className="flex flex-col">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Mail className="h-5 w-5 text-primary" />
                  Sync Gmail Bank Alerts
                </CardTitle>
                <CardDescription>
                  Testing-mode whitelisted accounts only (<code>gmail.readonly</code>{' '}
                  restricted scope) — closes India&apos;s Jan 2027 sub-₹500 UPI
                  SMS alert cutoff.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 space-y-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => void handleConnectGmailOAuth()}
                  disabled={isConnectingGmail}
                >
                  {isConnectingGmail ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Mail className="mr-2 h-4 w-4" />
                  )}
                  {gmailAccessToken
                    ? 'Reconnect Gmail (OAuth Token Ready)'
                    : 'Connect Gmail (Google OAuth)'}
                </Button>
                <div className="space-y-1">
                  <Label htmlFor="gmail-token" className="text-xs">
                    Or paste Testing-mode OAuth access token
                  </Label>
                  <Input
                    id="gmail-token"
                    type="password"
                    placeholder="ya29...."
                    value={gmailAccessToken}
                    onChange={(e) => setGmailAccessToken(e.target.value)}
                  />
                </div>
                {gmailResult && (
                  <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-3 text-sm">
                    Synced <strong>{gmailResult.synced_count}</strong> alert(s),
                    skipped <strong>{gmailResult.duplicates_skipped}</strong>{' '}
                    duplicate(s).
                  </div>
                )}
              </CardContent>
              <CardFooter>
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => void handleSyncGmail()}
                  disabled={isSyncingGmail}
                >
                  {isSyncingGmail ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-2 h-4 w-4" />
                  )}
                  Sync Gmail Bank Alerts
                </Button>
              </CardFooter>
            </Card>

            {/* Card 3: Live Android SMS Webhook */}
            <Card className="flex flex-col">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageSquareText className="h-5 w-5 text-primary" />
                  Live Android SMS Webhook
                </CardTitle>
                <CardDescription>
                  Forward HDFC/ICICI/Axis/SBI SMS alerts with{' '}
                  <code>X-Webhook-Secret</code>. Every alert is PII-scrubbed
                  before storage.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Webhook URL</Label>
                  <div className="flex gap-1">
                    <Input
                      readOnly
                      value={
                        webhookUrl || 'Set NEXT_PUBLIC_FASTAPI_URL in .env.local'
                      }
                      className="font-mono text-xs"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => void handleCopy(webhookUrl, 'url')}
                      disabled={!webhookUrl}
                      aria-label="Copy webhook URL"
                    >
                      {copiedField === 'url' ? (
                        <Check className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">X-Webhook-Secret</Label>
                  <div className="flex gap-1">
                    <Input
                      readOnly
                      type={showSecret ? 'text' : 'password'}
                      value={webhookSecret ?? 'Not loaded yet'}
                      className="font-mono text-xs"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setShowSecret((prev) => !prev)}
                      disabled={!webhookSecret}
                      aria-label="Toggle webhook secret visibility"
                    >
                      {showSecret ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() =>
                        void handleCopy(webhookSecret ?? '', 'secret')
                      }
                      disabled={!webhookSecret}
                      aria-label="Copy webhook secret"
                    >
                      {copiedField === 'secret' ? (
                        <Check className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
                {smsResult && (
                  <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-3 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="h-4 w-4" />
                      <span>
                        {smsResult.status === 'duplicate'
                          ? 'Duplicate ignored'
                          : 'Ingested & PII-scrubbed'}{' '}
                        &bull; {smsResult.category}
                      </span>
                    </div>
                    <p className="font-mono text-muted-foreground break-all">
                      {smsResult.scrubbed_narration}
                    </p>
                    <Link
                      href="/transactions"
                      className="inline-block underline text-primary"
                    >
                      View live in Transactions &rarr;
                    </Link>
                  </div>
                )}
              </CardContent>
              <CardFooter>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => void handleSendTestSms()}
                  disabled={isSendingTestSms}
                >
                  {isSendingTestSms ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <MessageSquareText className="mr-2 h-4 w-4" />
                  )}
                  Send Test ₹450 Swiggy UPI SMS
                </Button>
              </CardFooter>
            </Card>
          </div>
        </AnimatedSection>

        {/* Liquidity Buffer & Monthly Income Settings (replaces pruned /settings) */}
        <AnimatedSection delay={0.05}>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Liquidity Buffer &amp; Income Baseline
              </CardTitle>
              <CardDescription>
                Used by the 60-day cash-flow forecaster and What-If Simulator to
                trigger buffer breach alerts.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => void handleSaveProfile(e)}
                className="grid gap-4 sm:grid-cols-3 sm:items-end"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="liquidity-buffer">
                    Liquidity Buffer Target (₹)
                  </Label>
                  <Input
                    id="liquidity-buffer"
                    type="number"
                    min="0"
                    step="500"
                    value={liquidityBuffer}
                    onChange={(e) => setLiquidityBuffer(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monthly-income">
                    Monthly Income Estimate (₹)
                  </Label>
                  <Input
                    id="monthly-income"
                    type="number"
                    min="0"
                    step="1000"
                    placeholder="e.g., 85000"
                    value={monthlyIncome}
                    onChange={(e) => setMonthlyIncome(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={isSavingProfile}>
                  {isSavingProfile ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save Baseline
                </Button>
              </form>
            </CardContent>
          </Card>
        </AnimatedSection>

        {/* Linked Accounts */}
        <AnimatedSection delay={0.1}>
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle>Linked Accounts</CardTitle>
                <CardDescription>
                  Total liquid balance across {accounts.length} account(s):{' '}
                  <strong className="text-foreground">
                    {formatINR(totalBalance)}
                  </strong>
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void refreshAccounts()}
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Refresh
                </Button>
                <Button size="sm" onClick={() => setIsLinkDialogOpen(true)}>
                  <PlusCircle className="mr-2 h-4 w-4" />
                  Link New Account
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {accountsError && (
                <Alert variant="destructive" className="mb-4">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>{accountsError}</AlertDescription>
                </Alert>
              )}

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {isLoadingAccounts ? (
                  Array.from({ length: 3 }).map((_, i) => (
                    <Card key={i}>
                      <CardHeader className="pb-2">
                        <Skeleton className="h-5 w-32" />
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <Skeleton className="h-8 w-36" />
                        <Skeleton className="h-4 w-44" />
                      </CardContent>
                    </Card>
                  ))
                ) : accounts.length > 0 ? (
                  accounts.map((account) => {
                    const Icon =
                      ACCOUNT_ICONS[account.account_type] ||
                      ACCOUNT_ICONS.default;
                    return (
                      <Card key={account.id} className="h-full">
                        <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2 gap-2">
                          <div className="space-y-1 min-w-0">
                            <CardTitle className="text-sm font-medium flex items-center gap-2">
                              <Icon className="size-4 text-muted-foreground shrink-0" />
                              <span className="truncate">{account.name}</span>
                            </CardTitle>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className="capitalize">
                                {account.account_type}
                              </Badge>
                              {account.masked_acc_number && (
                                <span className="text-xs font-mono text-muted-foreground">
                                  {account.masked_acc_number}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              onClick={() => {
                                setSelectedAccount(account);
                                setIsEditDialogOpen(true);
                              }}
                              aria-label={`Edit ${account.name}`}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              onClick={() => setAccountToDelete(account)}
                              aria-label={`Delete ${account.name}`}
                            >
                              <Trash2 className="size-4 text-destructive" />
                            </Button>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <div className="text-2xl font-bold">
                            {formatINR(Number(account.balance))}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            {account.institution || 'Manually linked account'}
                          </p>
                        </CardContent>
                      </Card>
                    );
                  })
                ) : (
                  <div className="col-span-full text-center text-muted-foreground py-12 space-y-2">
                    <p className="font-medium text-foreground">
                      No accounts linked yet.
                    </p>
                    <p className="text-sm">
                      Click &quot;Connect Account Aggregator (ReBIT v2.0)&quot;
                      above for an instant 180-day Indian ledger, or link an
                      account manually.
                    </p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </AnimatedSection>
      </main>

      <LinkAccountDialog
        isOpen={isLinkDialogOpen}
        setIsOpen={setIsLinkDialogOpen}
        onSuccess={() => void refreshAccounts()}
      />
      <EditAccountDialog
        isOpen={isEditDialogOpen}
        setIsOpen={setIsEditDialogOpen}
        account={selectedAccount}
        onSuccess={() => void refreshAccounts()}
      />

      <AlertDialog
        open={Boolean(accountToDelete)}
        onOpenChange={(open) => {
          if (!open) setAccountToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Account?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove &quot;{accountToDelete?.name}&quot;
              and cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDeleteAccount()}
              disabled={isDeleting}
              className="bg-destructive hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
