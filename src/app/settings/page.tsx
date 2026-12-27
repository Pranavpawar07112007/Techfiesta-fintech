'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  Globe,
  Loader2,
  RotateCcw,
  Save,
  Trash2,
  User,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { apiDelete, apiGet, apiPatch } from '@/lib/api-client';
import { createClient } from '@/lib/supabase/client';
import {
  applyGoogleTranslateLanguage,
  getSavedLanguage,
  INDIAN_LANGUAGES,
} from '@/components/google-translate';
import { cn } from '@/lib/utils';

export default function SettingsPage() {
  const router = useRouter();
  const { toast } = useToast();

  const [selectedLang, setSelectedLang] = useState('en');
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [monthlyIncome, setMonthlyIncome] = useState('');
  const [liquidityBuffer, setLiquidityBuffer] = useState('15000');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    setSelectedLang(getSavedLanguage());
    const supabase = createClient();
    void supabase.auth.getUser().then(({ data }) => {
      setUserEmail(data.user?.email ?? null);
      const metaName =
        (data.user?.user_metadata?.full_name as string | undefined) ||
        (data.user?.user_metadata?.name as string | undefined) ||
        '';
      setFullName(metaName);
    });
    void apiGet<{
      profile?: {
        liquidity_buffer_target?: number | null;
        monthly_income_estimate?: number | null;
      } | null;
    }>('/api/v1/accounts')
      .then((res) => {
        if (res.profile) {
          setLiquidityBuffer(
            String(res.profile.liquidity_buffer_target ?? 15000)
          );
          setMonthlyIncome(
            res.profile.monthly_income_estimate != null
              ? String(res.profile.monthly_income_estimate)
              : ''
          );
        }
      })
      .catch(() => {
        // Leave inputs editable if backend is momentarily offline
      });
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBuffer = Number(liquidityBuffer);
    const parsedIncome = monthlyIncome.trim() === '' ? 0 : Number(monthlyIncome);
    if (!Number.isFinite(parsedBuffer) || parsedBuffer < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid liquidity buffer',
        description: 'Enter a number greater than or equal to ₹0.',
      });
      return;
    }
    if (!Number.isFinite(parsedIncome) || parsedIncome < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid monthly income',
        description: 'Enter a number greater than or equal to ₹0.',
      });
      return;
    }

    setIsSavingProfile(true);
    try {
      const supabase = createClient();
      const { error: authErr } = await supabase.auth.updateUser({
        data: { full_name: fullName.trim() },
      });
      if (authErr) throw authErr;

      await apiPatch('/api/v1/accounts/profile', {
        liquidity_buffer_target: parsedBuffer,
        monthly_income_estimate: parsedIncome,
      });

      toast({
        title: 'Profile updated',
        description: 'Your name and financial targets have been saved.',
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not update profile',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleLanguageSelect = (code: string, label: string) => {
    setSelectedLang(code);
    applyGoogleTranslateLanguage(code);
    toast({
      title: `Language switched to ${label}`,
      description: 'Google Translate is updating the page.',
    });
  };

  const handleDeleteAccount = async () => {
    if (confirmText.trim().toUpperCase() !== 'DELETE') return;
    setIsDeleting(true);
    try {
      await apiDelete<{ deleted: boolean }>('/api/v1/accounts/me');
      const supabase = createClient();
      await supabase.auth.signOut();
      try {
        window.localStorage.clear();
      } catch {
        // Ignore storage errors
      }
      toast({
        title: 'Account permanently deleted',
        description: 'All your FinSaathi data and credentials have been removed.',
      });
      router.replace('/login');
    } catch (err) {
      setIsDeleting(false);
      toast({
        variant: 'destructive',
        title: 'Could not delete account',
        description:
          err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Update your profile details, choose your preferred Indian language
          across FinSaathi, or permanently delete your account.
        </p>
      </div>

      {/* User Details */}
      <Card>
        <form onSubmit={handleSaveProfile}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <User className="size-5 text-primary" />
              User Details
            </CardTitle>
            <CardDescription>
              Update your display name and default cash-flow targets used by the
              forecaster and health score.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="settings-full-name">Full Name</Label>
              <Input
                id="settings-full-name"
                name="fullName"
                placeholder="Your full name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-email">Email Address</Label>
              <Input
                id="settings-email"
                name="email"
                value={userEmail ?? ''}
                disabled
                readOnly
                className="bg-muted/50"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-monthly-income">
                Monthly Income Estimate (₹)
              </Label>
              <Input
                id="settings-monthly-income"
                name="monthlyIncome"
                type="number"
                min="0"
                step="100"
                placeholder="e.g. 85000"
                value={monthlyIncome}
                onChange={(e) => setMonthlyIncome(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-liquidity-buffer">
                Liquidity Buffer Target (₹)
              </Label>
              <Input
                id="settings-liquidity-buffer"
                name="liquidityBuffer"
                type="number"
                min="0"
                step="500"
                placeholder="e.g. 15000"
                value={liquidityBuffer}
                onChange={(e) => setLiquidityBuffer(e.target.value)}
              />
            </div>
          </CardContent>
          <CardFooter className="flex justify-end border-t pt-4">
            <Button type="submit" disabled={isSavingProfile}>
              {isSavingProfile ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Save className="mr-2 size-4" />
              )}
              Save Details
            </Button>
          </CardFooter>
        </form>
      </Card>

      {/* Preferred Indian Language (Google Translate) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Globe className="size-5 text-primary" />
            Preferred Indian Language
          </CardTitle>
          <CardDescription>
            Translates the entire FinSaathi interface using Google Translate.
            Your selection is remembered across all pages.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {INDIAN_LANGUAGES.map((lang) => {
              const active = selectedLang === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => handleLanguageSelect(lang.code, lang.label)}
                  className={cn(
                    'flex items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm transition-colors',
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-card hover:bg-muted/70'
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{lang.nativeLabel}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {lang.label}
                    </p>
                  </div>
                  {active && <Check className="size-4 shrink-0 text-primary" />}
                </button>
              );
            })}
          </div>
        </CardContent>
        <CardFooter className="flex items-center justify-between border-t pt-4">
          <p className="text-xs text-muted-foreground">
            Powered by Google Translate widget.
          </p>
          {selectedLang !== 'en' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleLanguageSelect('en', 'English')}
            >
              <RotateCcw className="mr-1.5 size-3.5" />
              Reset to English
            </Button>
          )}
        </CardFooter>
      </Card>

      {/* Privacy & Data Control */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Check className="size-5 text-emerald-600 dark:text-emerald-400" />
            Privacy &amp; AI Data Handling
          </CardTitle>
          <CardDescription>
            FinSaathi scrubs Indian account numbers, card digits, UPI VPAs,
            UTR/reference IDs, and phone numbers locally before any AI call.
            Currency amounts and merchant names are tagged{' '}
            <code className="font-mono text-xs">translate=&quot;no&quot;</code>{' '}
            so translation never alters your figures.
          </CardDescription>
        </CardHeader>
      </Card>

      {/* Danger Zone: Complete Account Deletion */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg text-destructive">
            <AlertTriangle className="size-5" />
            Delete Account Completely
          </CardTitle>
          <CardDescription>
            Permanently remove your FinSaathi login
            {userEmail ? ` (${userEmail})` : ''}, linked accounts, all
            transactions, learned merchant rules, and detected subscriptions.
            This action cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardFooter className="flex items-center justify-end border-t border-destructive/20 pt-4">
          <AlertDialog
            onOpenChange={(open) => {
              if (!open) setConfirmText('');
            }}
          >
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={isDeleting}>
                {isDeleting ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <Trash2 className="mr-2 size-4" />
                )}
                Delete My Account
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                <AlertDialogDescription>
                  This will permanently delete your account, all bank accounts,
                  transactions, subscriptions, and merchant rules. Type{' '}
                  <strong className="text-foreground">DELETE</strong> below to
                  confirm.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="space-y-2 py-2">
                <Label htmlFor="confirm-delete-account">
                  Confirmation phrase
                </Label>
                <Input
                  id="confirm-delete-account"
                  name="confirmDelete"
                  placeholder="Type DELETE"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeleting}>
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={
                    confirmText.trim().toUpperCase() !== 'DELETE' || isDeleting
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    void handleDeleteAccount();
                  }}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {isDeleting ? 'Deleting...' : 'Permanently Delete'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardFooter>
      </Card>
    </main>
  );
}
