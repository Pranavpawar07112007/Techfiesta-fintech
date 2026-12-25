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
import type { AccountRow, AccountType } from '@/lib/supabase/types';

const accountSchema = z.object({
  name: z.string().min(1, 'Account name is required'),
  institution: z.string().optional(),
  account_type: z.enum(['checking', 'savings', 'credit', 'wallet']),
  masked_acc_number: z.string().optional(),
  balance: z.coerce.number().finite('Enter a valid numeric balance'),
});

type AccountFormData = z.infer<typeof accountSchema>;

interface EditAccountDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  account: AccountRow | null;
  onSuccess?: () => void;
}

export function EditAccountDialog({
  isOpen,
  setIsOpen,
  account,
  onSuccess,
}: EditAccountDialogProps) {
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AccountFormData>({
    resolver: zodResolver(accountSchema),
  });

  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (account) {
      reset({
        name: account.name,
        institution: account.institution ?? '',
        account_type: account.account_type,
        masked_acc_number: account.masked_acc_number ?? '',
        balance: Number(account.balance),
      });
    }
  }, [account, reset]);

  const onSubmit = async (data: AccountFormData) => {
    if (!account) {
      setFormError('No account selected.');
      return;
    }
    setFormError(null);

    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('accounts')
        .update({
          name: data.name.trim(),
          institution: data.institution?.trim() || null,
          account_type: data.account_type as AccountType,
          masked_acc_number: data.masked_acc_number?.trim() || null,
          balance: data.balance,
          updated_at: new Date().toISOString(),
        })
        .eq('id', account.id);

      if (error) {
        throw error;
      }

      setIsOpen(false);
      onSuccess?.();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'Failed to update account. Please try again.'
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
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Edit Account</DialogTitle>
          <DialogDescription>
            Update account metadata and current INR balance.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="grid gap-4 py-4"
        >
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-acc-name" className="text-right">
              Name
            </Label>
            <div className="col-span-3">
              <Input
                id="edit-acc-name"
                {...register('name')}
                className={errors.name ? 'border-destructive' : ''}
              />
              {errors.name && (
                <p className="text-destructive text-sm mt-1">
                  {errors.name.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-acc-inst" className="text-right">
              Institution
            </Label>
            <div className="col-span-3">
              <Input id="edit-acc-inst" {...register('institution')} />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-acc-type" className="text-right">
              Type
            </Label>
            <div className="col-span-3">
              <Controller
                name="account_type"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="edit-acc-type">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="savings">Savings</SelectItem>
                      <SelectItem value="checking">Checking</SelectItem>
                      <SelectItem value="credit">Credit</SelectItem>
                      <SelectItem value="wallet">Wallet</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-acc-masked" className="text-right">
              Masked A/c
            </Label>
            <div className="col-span-3">
              <Input id="edit-acc-masked" {...register('masked_acc_number')} />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="edit-acc-balance" className="text-right">
              Balance (₹)
            </Label>
            <div className="col-span-3">
              <Input
                id="edit-acc-balance"
                type="number"
                step="any"
                {...register('balance')}
                className={errors.balance ? 'border-destructive' : ''}
              />
              {errors.balance && (
                <p className="text-destructive text-sm mt-1">
                  {errors.balance.message}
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
