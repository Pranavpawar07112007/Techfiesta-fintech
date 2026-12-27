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
  Loader2,
  AlertTriangle,
  Save,
  Upload,
} from 'lucide-react';
import { LinkAccountDialog } from '@/components/link-account-dialog';
import { EditAccountDialog } from '@/components/accounts/edit-account-dialog';
import { ImportTransactionsDialog } from '@/components/transactions/import-transactions-dialog';
import { AnimatedSection } from '@/components/animated-section';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { apiGet, apiPatch } from '@/lib/api-client';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/hooks/use-toast';
import {
  formatINR,
  type AccountRow,
  type AccountsApiResponse,
} from '@/lib/supabase/types';

function getAccountIcon(accountType?: string | null) {
  switch ((accountType || '').toLowerCase()) {
    case 'savings':
      return PiggyBank;
    case 'credit':
      return CreditCard;
    case 'wallet':
      return Wallet;
    default:
      return Landmark;
  }
}

export default function AccountsPage() {
  const { toast } = useToast();
  const {
    data: accounts,
    isLoading,
    error: accountsError,
    refresh: refreshAccounts,
  } = useRealtimeTable<AccountRow>('accounts', {
    column: 'created_at',
    ascending: false,
  });

  const [isLinkOpen, setIsLinkOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountRow | null>(null);
  const [deletingAccount, setDeletingAccount] = useState<AccountRow | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // Cash-flow baseline state
  const [liquidityBuffer, setLiquidityBuffer] = useState('15000');
  const [monthlyIncome, setMonthlyIncome] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileWarning, setProfileWarning] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setProfileWarning(null);
    try {
      const apiRes = await apiGet<AccountsApiResponse>('/api/v1/accounts');
      if (apiRes.profile) {
        setLiquidityBuffer(
          String(apiRes.profile.liquidity_buffer_target ?? 15000)
        );
        setMonthlyIncome(
          apiRes.profile.monthly_income_estimate != null
            ? String(apiRes.profile.monthly_income_estimate)
            : ''
        );
      }
    } catch (err) {
      setProfileWarning(
        err instanceof Error ? err.message : 'Could not load profile settings.'
      );
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleSaveBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBuffer = Number(liquidityBuffer);
    const parsedIncome =
      monthlyIncome.trim() === '' ? 0 : Number(monthlyIncome);

    if (!Number.isFinite(parsedBuffer) || parsedBuffer < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid liquidity buffer',
        description: 'Enter a valid INR amount >= 0.',
      });
      return;
    }
    if (!Number.isFinite(parsedIncome) || parsedIncome < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid monthly income',
        description: 'Enter a valid INR amount >= 0.',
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
        title: 'Cash-flow baseline saved',
        description:
          'Your health score and 60-day forecast will use these updated targets.',
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description:
          err instanceof Error ? err.message : 'Could not update baseline.',
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingAccount) return;
    setIsDeleting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('accounts')
        .delete()
        .eq('id', deletingAccount.id);
      if (error) throw error;

      toast({
        title: 'Account removed',
        description: `${deletingAccount.name} has been deleted.`,
      });
      setDeletingAccount(null);
      await refreshAccounts();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Delete failed',
        description:
          err instanceof Error ? err.message : 'Could not delete account.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const totalBalance = accounts.reduce(
    (sum, acc) => sum + (Number(acc.balance) || 0),
    0
  );

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 md:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Accounts</h1>
          <p className="text-sm text-muted-foreground">
            Manage your linked accounts, import bank statements (PDF or CSV),
            and configure your cash-flow safety buffer.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setIsImportOpen(true)}>
            <Upload className="mr-2 h-4 w-4" />
            Import Statement (PDF / CSV)
          </Button>
          <Button onClick={() => setIsLinkOpen(true)}>
            <PlusCircle className="mr-2 h-4 w-4" />
            Link Account
          </Button>
        </div>
      </div>

      {profileWarning && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Profile Sync Notice</AlertTitle>
          <AlertDescription>{profileWarning}</AlertDescription>
        </Alert>
      )}

      {accountsError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load accounts</AlertTitle>
          <AlertDescription>{accountsError}</AlertDescription>
        </Alert>
      )}

      {/* Linked Accounts */}
      <AnimatedSection>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
            <div>
              <CardTitle className="text-lg">Linked Accounts</CardTitle>
              <CardDescription>
                {accounts.length} account{accounts.length === 1 ? '' : 's'}{' '}
                tracked
              </CardDescription>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Total Balance</p>
              <p
                translate="no"
                className="notranslate text-xl font-bold tabular-nums"
              >
                {formatINR(totalBalance)}
              </p>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : accounts.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-10 text-center">
                <Landmark className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">No accounts linked yet</p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Click &ldquo;Link Account&rdquo; to add a bank account, credit
                  card, or wallet, then import your PDF or CSV statement.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {accounts.map((acc) => {
                  const Icon = getAccountIcon(acc.account_type);
                  return (
                    <Card key={acc.id} className="bg-muted/20">
                      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <CardTitle className="truncate text-sm font-semibold">
                              {acc.name}
                            </CardTitle>
                            <Badge
                              variant="secondary"
                              className="mt-1 text-[10px] capitalize"
                            >
                              {acc.account_type || 'savings'}
                            </Badge>
                          </div>
                        </div>
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={`Edit ${acc.name}`}
                            onClick={() => setEditingAccount(acc)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:text-destructive"
                            aria-label={`Delete ${acc.name}`}
                            onClick={() => setDeletingAccount(acc)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <p
                          translate="no"
                          className="notranslate text-2xl font-bold tabular-nums"
                        >
                          {formatINR(Number(acc.balance) || 0)}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </AnimatedSection>

      {/* Cash-Flow Baseline */}
      <AnimatedSection delay={0.05}>
        <Card>
          <form onSubmit={(e) => void handleSaveBaseline(e)}>
            <CardHeader>
              <CardTitle className="text-lg">Cash-Flow Baseline</CardTitle>
              <CardDescription>
                Default targets used by your 60-day cash-flow forecast, breach
                alerts, and financial health score.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="baseline-buffer">
                  Liquidity Buffer Target (₹)
                </Label>
                <Input
                  id="baseline-buffer"
                  name="liquidity_buffer_target"
                  type="number"
                  min="0"
                  step="500"
                  value={liquidityBuffer}
                  onChange={(e) => setLiquidityBuffer(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="baseline-income">
                  Monthly Income Estimate (₹)
                </Label>
                <Input
                  id="baseline-income"
                  name="monthly_income_estimate"
                  type="number"
                  min="0"
                  step="500"
                  placeholder="Optional fallback for cold-start"
                  value={monthlyIncome}
                  onChange={(e) => setMonthlyIncome(e.target.value)}
                />
              </div>
            </CardContent>
            <CardFooter className="flex justify-end border-t pt-4">
              <Button type="submit" disabled={isSavingProfile}>
                {isSavingProfile ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Save Baseline
              </Button>
            </CardFooter>
          </form>
        </Card>
      </AnimatedSection>

      {/* Dialogs */}
      <LinkAccountDialog
        isOpen={isLinkOpen}
        setIsOpen={setIsLinkOpen}
        onSuccess={() => void refreshAccounts()}
      />
      <ImportTransactionsDialog
        isOpen={isImportOpen}
        setIsOpen={setIsImportOpen}
        onSuccess={() => void refreshAccounts()}
      />
      {editingAccount && (
        <EditAccountDialog
          isOpen={Boolean(editingAccount)}
          setIsOpen={(open) => {
            if (!open) setEditingAccount(null);
          }}
          account={editingAccount}
          onSuccess={() => void refreshAccounts()}
        />
      )}
      <AlertDialog
        open={Boolean(deletingAccount)}
        onOpenChange={(open) => {
          if (!open) setDeletingAccount(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete account?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes <strong>{deletingAccount?.name}</strong> from your
              FinSaathi ledger.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
