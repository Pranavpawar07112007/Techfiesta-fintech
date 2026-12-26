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

    let backendErrMsg: string | null = null;
    try {
      const apiRes = await apiGet<AccountsApiResponse>('/api/v1/accounts');
      if (apiRes.profile) {
        setLiquidityBuffer(String(apiRes.profile.liquidity_buffer_target ?? 15000));
        setMonthlyIncome(
          apiRes.profile.monthly_income_estimate != null
            ? String(apiRes.profile.monthly_income_estimate)
            : ''
        );
        setWebhookSecret(apiRes.profile.webhook_secret ?? null);
      } else {
        setLiquidityBuffer('15000');
        setMonthlyIncome('');
        setWebhookSecret(null);
      }
      return;
    } catch (err) {
      backendErrMsg =
        err instanceof Error ? err.message : 'Backend API unavailable';
    }

    if (!session?.user) {
      setProfileWarning(`Backend API unavailable (${backendErrMsg}).`);
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select(
        'liquidity_buffer_target, monthly_income_estimate, webhook_secret'
      )
      .eq('user_id', session.user.id)
      .maybeSingle<
        Pick<
          ProfileRow,
          'liquidity_buffer_target' | 'monthly_income_estimate' | 'webhook_secret'
        >
      >();

    if (profileError) {
      setWebhookSecret(null);
      setProfileWarning(
        `Backend API unavailable (${backendErrMsg}). Direct Supabase profile query failed: ${profileError.message}`
      );
      return;
    }

    if (profile) {
      setLiquidityBuffer(String(profile.liquidity_buffer_target ?? 15000));
      setMonthlyIncome(
        profile.monthly_income_estimate != null
          ? String(profile.monthly_income_estimate)
          : ''
      );
      setWebhookSecret(profile.webhook_secret ?? null);
      setProfileWarning(
        `Backend API unavailable (${backendErrMsg}). Loaded profile from Supabase directly.`
      );
      return;
    }

    setWebhookSecret(null);
    setProfileWarning(
      `Backend API unavailable (${backendErrMsg}). No profile row found in Supabase yet for this user.`
    );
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

        {/* Top Summary & Actions */}
        <AnimatedSection>
          <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Total Liquid Balance &middot; {accounts.length} Account{accounts.length === 1 ? '' : 's'}
              </p>
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatINR(totalBalance)}
              </div>
              <p className="text-sm text-muted-foreground">
                Manage linked bank accounts, cash-flow buffer, and sync sources.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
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
          </div>
        </AnimatedSection>

        {/* Linked Accounts (Above the Fold) */}
        <AnimatedSection delay={0.05}>
          <div className="space-y-3">
            <h2 className="text-sm font-medium uppercase tracking-wider text-muted-foreground">
              Linked Accounts
            </h2>
            {accountsError && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{accountsError}</AlertDescription>
              </Alert>
            )}

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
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
                    <Card key={account.id} className="group transition-colors hover:border-primary/40">
                      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3 gap-2">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/70">
                            <Icon className="h-4 w-4 text-foreground" />
                          </div>
                          <div className="space-y-0.5 min-w-0">
                            <CardTitle className="text-sm font-medium truncate">
                              {account.name}
                            </CardTitle>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="capitalize">{account.account_type}</span>
                              {account.masked_acc_number && (
                                <>
                                  <span>&middot;</span>
                                  <span className="font-mono">
                                    {account.masked_acc_number}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => {
                              setSelectedAccount(account);
                              setIsEditDialogOpen(true);
                            }}
                            aria-label={`Edit ${account.name}`}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => setAccountToDelete(account)}
                            aria-label={`Delete ${account.name}`}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      </CardHeader>
                      <CardContent className="pt-0">
                        <div className="text-2xl font-semibold tracking-tight tabular-nums">
                          {formatINR(Number(account.balance))}
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          {account.institution || 'Manually linked'}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })
              ) : (
                <div className="col-span-full rounded-xl border border-dashed py-10 px-4 text-center space-y-1.5">
                  <p className="text-sm font-medium text-foreground">
                    No accounts linked yet
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Link an account manually above or load the sample ReBIT v2.0 ledger below.
                  </p>
                </div>
              )}
            </div>
          </div>
        </AnimatedSection>

        {/* Liquidity Buffer & Monthly Income Settings */}
        <AnimatedSection delay={0.08}>
          <Card>
            <CardContent className="pt-6">
              <form
                onSubmit={(e) => void handleSaveProfile(e)}
                className="grid gap-4 lg:grid-cols-[1.2fr_1fr_1fr_auto] lg:items-end"
              >
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold">Cash-Flow Baseline</h2>
                  <p className="text-xs text-muted-foreground">
                    Sets buffer breach alerts for forecasts and What-If simulations.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="liquidity-buffer" className="text-xs">
                    Liquidity Buffer (₹)
                  </Label>
                  <Input
                    id="liquidity-buffer"
                    name="liquidityBuffer"
                    type="number"
                    min="0"
                    step="500"
                    className="tabular-nums"
                    value={liquidityBuffer}
                    onChange={(e) => setLiquidityBuffer(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monthly-income" className="text-xs">
                    Monthly Income (₹)
                  </Label>
                  <Input
                    id="monthly-income"
                    name="monthlyIncome"
                    type="number"
                    min="0"
                    step="1000"
                    placeholder="e.g., 85000"
                    className="tabular-nums"
                    value={monthlyIncome}
                    onChange={(e) => setMonthlyIncome(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={isSavingProfile} className="w-full lg:w-auto">
                  {isSavingProfile ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save
                </Button>
              </form>
            </CardContent>
          </Card>
        </AnimatedSection>

        {/* Sync Sources */}
        <AnimatedSection delay={0.1}>
          <div className="space-y-3">
            <h2 className="text-sm font-medium uppercase tracking-wider text-muted-foreground">
              Transaction Sync Sources
            </h2>
            <div className="grid gap-4 lg:grid-cols-3">
              {/* Card 1: ReBIT AA v2.0 Sandbox */}
              <Card className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border bg-muted/70">
                      <Database className="h-4 w-4 text-primary" />
                    </div>
                    <CardTitle className="text-sm font-semibold">
                      Account Aggregator
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs pt-1">
                    Load a 6-month sample INR/UPI ledger with recurring bills.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex-1 space-y-3">
                  <ul className="space-y-2 text-xs text-muted-foreground">
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>180-day Indian INR/UPI ledger</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>7 recurring bills &amp; EMIs pre-seeded</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>Masked account &amp; UPI narrations</span>
                    </li>
                  </ul>
                  {rebitResult && (
                    <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-3 text-xs space-y-1">
                      <p className="font-medium text-emerald-700 dark:text-emerald-400">
                        Sample ledger synced
                      </p>
                      <p className="text-muted-foreground tabular-nums">
                        {rebitResult.inserted_txns} transactions &middot;{' '}
                        {rebitResult.recurring_detected} recurring bills
                        {typeof rebitResult.health_score === 'number'
                          ? ` · Score ${rebitResult.health_score.toFixed(1)}`
                          : ''}
                      </p>
                    </div>
                  )}
                </CardContent>
                <CardFooter>
                  <Button
                    className="w-full h-auto min-h-9 py-2 whitespace-normal text-center leading-snug"
                    size="sm"
                    onClick={() => void handleConnectRebit()}
                    disabled={isRunningRebit}
                  >
                    {isRunningRebit ? (
                      <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <Database className="mr-2 h-4 w-4 shrink-0" />
                    )}
                    <span>Connect Account Aggregator (ReBIT v2.0)</span>
                  </Button>
                </CardFooter>
              </Card>

              {/* Card 2: Gmail Bank Alerts */}
              <Card className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border bg-muted/70">
                      <Mail className="h-4 w-4 text-primary" />
                    </div>
                    <CardTitle className="text-sm font-semibold">
                      Gmail Bank Alerts
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs pt-1">
                    Read-only access to alert emails (whitelisted test accounts).
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex-1 space-y-2.5">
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
                      ? 'Reconnect Gmail (Ready)'
                      : 'Connect Gmail'}
                  </Button>
                  <div className="space-y-1">
                    <Label htmlFor="gmail-token" className="text-xs text-muted-foreground">
                      Or paste test OAuth token
                    </Label>
                    <Input
                      id="gmail-token"
                      name="gmailAccessToken"
                      type="password"
                      autoComplete="off"
                      placeholder="ya29...."
                      className="h-8 text-xs font-mono"
                      value={gmailAccessToken}
                      onChange={(e) => setGmailAccessToken(e.target.value)}
                    />
                  </div>
                  {gmailResult && (
                    <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-2.5 text-xs tabular-nums">
                      Synced {gmailResult.synced_count} alert(s), skipped{' '}
                      {gmailResult.duplicates_skipped} duplicate(s).
                    </div>
                  )}
                </CardContent>
                <CardFooter>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full h-auto min-h-9 py-2 whitespace-normal text-center leading-snug"
                    onClick={() => void handleSyncGmail()}
                    disabled={isSyncingGmail}
                  >
                    {isSyncingGmail ? (
                      <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-2 h-4 w-4 shrink-0" />
                    )}
                    <span>Sync Gmail Bank Alerts</span>
                  </Button>
                </CardFooter>
              </Card>

              {/* Card 3: Live Android SMS Webhook */}
              <Card className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border bg-muted/70">
                      <MessageSquareText className="h-4 w-4 text-primary" />
                    </div>
                    <CardTitle className="text-sm font-semibold">
                      Android SMS Webhook
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs pt-1">
                    Forward HDFC, ICICI, Axis, or SBI SMS alerts. Masked before storage.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex-1 space-y-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="sms-webhook-url" className="text-xs text-muted-foreground">Endpoint URL</Label>
                    <div className="flex gap-1">
                      <Input
                        id="sms-webhook-url"
                        name="smsWebhookUrl"
                        readOnly
                        value={
                          webhookUrl || 'Set NEXT_PUBLIC_FASTAPI_URL in .env.local'
                        }
                        className="h-8 font-mono text-xs"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        onClick={() => void handleCopy(webhookUrl, 'url')}
                        disabled={!webhookUrl}
                        aria-label="Copy webhook URL"
                      >
                        {copiedField === 'url' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sms-webhook-secret" className="text-xs text-muted-foreground">Webhook Secret</Label>
                    <div className="flex gap-1">
                      <Input
                        id="sms-webhook-secret"
                        name="smsWebhookSecret"
                        autoComplete="off"
                        readOnly
                        type={showSecret ? 'text' : 'password'}
                        value={webhookSecret ?? 'Not loaded yet'}
                        className="h-8 font-mono text-xs"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        onClick={() => setShowSecret((prev) => !prev)}
                        disabled={!webhookSecret}
                        aria-label="Toggle webhook secret visibility"
                      >
                        {showSecret ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        onClick={() =>
                          void handleCopy(webhookSecret ?? '', 'secret')
                        }
                        disabled={!webhookSecret}
                        aria-label="Copy webhook secret"
                      >
                        {copiedField === 'secret' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>
                  {smsResult && (
                    <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-2.5 text-xs space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>
                          {smsResult.status === 'duplicate'
                            ? 'Duplicate ignored'
                            : 'Ingested & masked'}{' '}
                          &middot; {smsResult.category}
                        </span>
                      </div>
                      <p className="font-mono text-muted-foreground break-all">
                        {smsResult.scrubbed_narration}
                      </p>
                      <Link
                        href="/transactions"
                        className="inline-block underline text-primary"
                      >
                        View in Transactions &rarr;
                      </Link>
                    </div>
                  )}
                </CardContent>
                <CardFooter>
                  <Button
                    variant="outline"
                    size="sm"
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
          </div>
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
