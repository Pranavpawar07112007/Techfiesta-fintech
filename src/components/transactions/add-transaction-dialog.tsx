'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { Loader2, Sparkles } from 'lucide-react';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import {
  FINSAATHI_CATEGORIES,
  type AccountRow,
  type CategorizeResponse,
  type FeedbackResponse,
  type TransactionRow,
} from '@/lib/supabase/types';

const MODES = ['UPI', 'NEFT', 'IMPS', 'RTGS', 'ACH', 'CARD', 'OTHERS'] as const;

const transactionSchema = z.object({
  merchant_raw: z.string().min(1, 'Merchant / narration is required'),
  amount: z.coerce.number().positive('Amount must be positive'),
  txn_timestamp: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  txn_type: z.enum(['DEBIT', 'CREDIT']),
  mode: z.enum(MODES),
  account_id: z.string().optional(),
  category: z.string().optional(),
});

type TransactionFormData = z.infer<typeof transactionSchema>;

interface AddTransactionDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  accounts: AccountRow[];
  onSuccess?: () => void;
}

export function AddTransactionDialog({
  isOpen,
  setIsOpen,
  accounts,
  onSuccess,
}: AddTransactionDialogProps) {
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [isPredicting, setIsPredicting] = useState(false);
  const [predictionHint, setPredictionHint] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    getValues,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<TransactionFormData>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      merchant_raw: '',
      amount: undefined,
      txn_timestamp: format(new Date(), 'yyyy-MM-dd'),
      txn_type: 'DEBIT',
      mode: 'UPI',
      account_id: '',
      category: '',
    },
  });

  const handlePredictCategory = async () => {
    const merchantRaw = getValues('merchant_raw')?.trim();
    const amount = Number(getValues('amount') || 0);
    const txnType = getValues('txn_type');

    if (!merchantRaw) {
      toast({
        variant: 'destructive',
        title: 'Enter Description',
        description: 'Provide a merchant or narration before auto-categorizing.',
      });
      return;
    }

    setIsPredicting(true);
    setPredictionHint(null);
    try {
      const result = await apiPost<CategorizeResponse>(
        '/api/v1/ml/categorize',
        {
          description: merchantRaw,
          merchant_name: merchantRaw,
          amount: Number.isFinite(amount)
            ? txnType === 'CREDIT'
              ? Math.abs(amount)
              : -Math.abs(amount)
            : 0,
        }
      );
      setValue('category', result.category);
      const confPct = Math.round(result.confidence * 100);
      setPredictionHint(
        `Predicted "${result.category}" (${confPct}% confidence)`
      );
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Categorization Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not reach the ML categorization endpoint.',
      });
    } finally {
      setIsPredicting(false);
    }
  };

  const onSubmit = async (data: TransactionFormData) => {
    setFormError(null);
    try {
      const cleanMerchant = data.merchant_raw.trim();
      const created = await apiPost<TransactionRow>('/api/v1/transactions', {
        description: cleanMerchant,
        merchant_name: cleanMerchant,
        amount:
          data.txn_type === 'CREDIT'
            ? Math.abs(data.amount)
            : -Math.abs(data.amount),
        category: data.category || 'Transfers & Others',
        transaction_type: data.txn_type === 'CREDIT' ? 'income' : 'expense',
        payment_method: data.mode || 'UPI',
        source: 'manual',
        txn_timestamp: `${data.txn_timestamp}T12:00:00Z`,
        ...(data.account_id ? { account_id: data.account_id } : {}),
      });

      if (data.category) {
        try {
          await apiPost<FeedbackResponse>('/api/v1/ml/feedback', {
            merchant_name: created?.merchant_name || cleanMerchant,
            category: data.category,
          });
          toast({
            title: 'Transaction Added',
            description:
              'Tier-1 rule learned — future transactions from this merchant will auto-tag',
          });
        } catch {
          toast({
            title: 'Transaction Added',
            description: 'Transaction saved to your ledger.',
          });
        }
      } else {
        toast({
          title: 'Transaction Added',
          description: 'Transaction saved and auto-categorized.',
        });
      }

      reset();
      setPredictionHint(null);
      setIsOpen(false);
      onSuccess?.();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to save transaction. Please try again.'
      );
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      setFormError(null);
      setPredictionHint(null);
    }
    setIsOpen(open);
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Transaction</DialogTitle>
          <DialogDescription>
            Record a new INR debit or credit. Leave category blank to use the
            3-tier Indian UPI ML categorizer.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="grid gap-4 py-4 max-h-[75vh] overflow-y-auto pr-2"
        >
          <div className="grid grid-cols-4 items-center gap-4">
            <Label className="text-right">Type</Label>
            <div className="col-span-3">
              <Controller
                name="txn_type"
                control={control}
                render={({ field }) => (
                  <RadioGroup
                    onValueChange={field.onChange}
                    value={field.value}
                    className="flex items-center gap-6"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="DEBIT" id="add-debit" />
                      <Label htmlFor="add-debit">Debit (Expense)</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="CREDIT" id="add-credit" />
                      <Label htmlFor="add-credit">Credit (Income)</Label>
                    </div>
                  </RadioGroup>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="add-merchant" className="text-right">
              Merchant
            </Label>
            <div className="col-span-3">
              <Input
                id="add-merchant"
                {...register('merchant_raw')}
                placeholder="e.g., UPI/DR/9912/SWIGGY INSTA"
                className={errors.merchant_raw ? 'border-destructive' : ''}
              />
              {errors.merchant_raw && (
                <p className="text-destructive text-sm mt-1">
                  {errors.merchant_raw.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="add-amount" className="text-right">
              Amount (₹)
            </Label>
            <div className="col-span-3">
              <Input
                id="add-amount"
                type="number"
                step="any"
                min="0"
                placeholder="450"
                {...register('amount')}
                className={errors.amount ? 'border-destructive' : ''}
              />
              {errors.amount && (
                <p className="text-destructive text-sm mt-1">
                  {errors.amount.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="add-mode" className="text-right">
              Mode
            </Label>
            <div className="col-span-3">
              <Controller
                name="mode"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="add-mode">
                      <SelectValue placeholder="Select mode" />
                    </SelectTrigger>
                    <SelectContent>
                      {MODES.map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="add-account" className="text-right">
              Account
            </Label>
            <div className="col-span-3">
              <Controller
                name="account_id"
                control={control}
                render={({ field }) => (
                  <Select
                    onValueChange={field.onChange}
                    value={field.value || ''}
                  >
                    <SelectTrigger id="add-account">
                      <SelectValue placeholder="Optional account" />
                    </SelectTrigger>
                    <SelectContent>
                      {accounts.map((acc) => (
                        <SelectItem key={acc.id} value={acc.id}>
                          {acc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-start gap-4">
            <Label htmlFor="add-category" className="text-right pt-2">
              Category
            </Label>
            <div className="col-span-3 space-y-2">
              <Controller
                name="category"
                control={control}
                render={({ field }) => (
                  <Select
                    onValueChange={field.onChange}
                    value={field.value || ''}
                  >
                    <SelectTrigger id="add-category">
                      <SelectValue placeholder="Auto-categorize with ML" />
                    </SelectTrigger>
                    <SelectContent>
                      {FINSAATHI_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handlePredictCategory()}
                disabled={isPredicting}
              >
                {isPredicting ? (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="mr-2 h-3.5 w-3.5" />
                )}
                Suggest via ML
              </Button>
              {predictionHint && (
                <p className="text-xs text-muted-foreground">{predictionHint}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="add-date" className="text-right">
              Date
            </Label>
            <div className="col-span-3">
              <Input
                id="add-date"
                type="date"
                {...register('txn_timestamp')}
                className={errors.txn_timestamp ? 'border-destructive' : ''}
              />
              {errors.txn_timestamp && (
                <p className="text-destructive text-sm mt-1">
                  {errors.txn_timestamp.message}
                </p>
              )}
            </div>
          </div>

          {formError && (
            <p className="text-destructive text-sm text-center">{formError}</p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Save Transaction
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
