'use client';

import { useState, useEffect } from 'react';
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
import { Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import {
  FINSAATHI_CATEGORIES,
  type AccountRow,
  type FeedbackResponse,
  type TransactionRow,
} from '@/lib/supabase/types';

const MODES = ['UPI', 'NEFT', 'IMPS', 'RTGS', 'ACH', 'CARD', 'OTHERS'] as const;

const transactionSchema = z.object({
  merchant_raw: z.string().min(1, 'Merchant is required'),
  amount: z.coerce.number().positive('Amount must be positive'),
  txn_timestamp: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  txn_type: z.enum(['DEBIT', 'CREDIT']),
  mode: z.string().min(1, 'Mode is required'),
  account_id: z.string().optional(),
  category: z.string().min(1, 'Category is required'),
});

type TransactionFormData = z.infer<typeof transactionSchema>;

interface EditTransactionDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  transaction: TransactionRow | null;
  accounts: AccountRow[];
  onSuccess?: () => void;
}

export function EditTransactionDialog({
  isOpen,
  setIsOpen,
  transaction,
  accounts,
  onSuccess,
}: EditTransactionDialogProps) {
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<TransactionFormData>({
    resolver: zodResolver(transactionSchema),
  });

  useEffect(() => {
    if (transaction) {
      reset({
        merchant_raw:
          transaction.merchant_normalized || transaction.merchant_raw,
        amount: Math.abs(Number(transaction.amount)),
        txn_timestamp: (transaction.txn_timestamp || '').slice(0, 10),
        txn_type: transaction.txn_type,
        mode: transaction.mode || 'UPI',
        account_id: transaction.account_id || '',
        category: transaction.category,
      });
    }
  }, [transaction, reset]);

  const onSubmit = async (data: TransactionFormData) => {
    if (!transaction) return;
    setFormError(null);

    const categoryChanged = data.category !== transaction.category;
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('transactions')
        .update({
          merchant_raw: data.merchant_raw.trim(),
          amount: Math.abs(data.amount),
          txn_type: data.txn_type,
          mode: data.mode,
          account_id: data.account_id || null,
          category: data.category,
          txn_timestamp: `${data.txn_timestamp}T12:00:00Z`,
          ...(categoryChanged
            ? { category_confidence: 1.0, category_source: 'rule' }
            : {}),
        })
        .eq('id', transaction.id);

      if (error) {
        throw error;
      }

      if (categoryChanged) {
        await apiPost<FeedbackResponse>('/api/v1/ml/feedback', {
          transaction_id: transaction.id,
          merchant_normalized:
            transaction.merchant_normalized || data.merchant_raw.trim(),
          corrected_category: data.category,
        });
        toast({
          title: 'Category Updated',
          description:
            'Tier-1 rule learned — future transactions from this merchant will auto-tag',
        });
      } else {
        toast({
          title: 'Transaction Updated',
          description: 'Changes saved successfully.',
        });
      }

      setIsOpen(false);
      onSuccess?.();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to update transaction. Please try again.'
      );
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      setFormError(null);
    }
    setIsOpen(open);
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Transaction</DialogTitle>
          <DialogDescription>
            Changing the category automatically teaches a Tier-1 merchant rule
            so future transactions auto-tag instantly.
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
                      <RadioGroupItem value="DEBIT" id="edit-debit" />
                      <Label htmlFor="edit-debit">Debit</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="CREDIT" id="edit-credit" />
                      <Label htmlFor="edit-credit">Credit</Label>
                    </div>
                  </RadioGroup>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-merchant" className="text-right">
              Merchant
            </Label>
            <div className="col-span-3">
              <Input
                id="edit-merchant"
                {...register('merchant_raw')}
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
            <Label htmlFor="edit-amount" className="text-right">
              Amount (₹)
            </Label>
            <div className="col-span-3">
              <Input
                id="edit-amount"
                type="number"
                step="any"
                min="0"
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
            <Label htmlFor="edit-category" className="text-right">
              Category
            </Label>
            <div className="col-span-3">
              <Controller
                name="category"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="edit-category">
                      <SelectValue placeholder="Select category" />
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
              {errors.category && (
                <p className="text-destructive text-sm mt-1">
                  {errors.category.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-mode" className="text-right">
              Mode
            </Label>
            <div className="col-span-3">
              <Controller
                name="mode"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="edit-mode">
                      <SelectValue placeholder="Mode" />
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
            <Label htmlFor="edit-account" className="text-right">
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
                    <SelectTrigger id="edit-account">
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

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-date" className="text-right">
              Date
            </Label>
            <div className="col-span-3">
              <Input
                id="edit-date"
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
              Save Changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
