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
import type { AccountType } from '@/lib/supabase/types';

const accountSchema = z.object({
  name: z.string().min(1, 'Account name is required'),
  institution: z.string().optional(),
  account_type: z.enum(['checking', 'savings', 'credit', 'wallet']),
  masked_acc_number: z.string().optional(),
  balance: z.coerce.number().finite('Enter a valid numeric balance'),
});

type AccountFormData = z.infer<typeof accountSchema>;

interface LinkAccountDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  onSuccess?: () => void;
}

export function LinkAccountDialog({
  isOpen,
  setIsOpen,
  onSuccess,
}: LinkAccountDialogProps) {
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AccountFormData>({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      name: '',
      institution: '',
      account_type: 'savings',
      masked_acc_number: '',
      balance: 0,
    },
  });
  const [formError, setFormError] = useState<string | null>(null);

  const onSubmit = async (data: AccountFormData) => {
    setFormError(null);
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        setFormError('You must be logged in to link an account.');
        return;
      }

      const { error } = await supabase.from('accounts').insert({
        user_id: session.user.id,
        name: data.name.trim(),
        institution: data.institution?.trim() || null,
        account_type: data.account_type as AccountType,
        masked_acc_number: data.masked_acc_number?.trim() || null,
        balance: data.balance,
        currency: 'INR',
      });

      if (error) {
        throw error;
      }

      reset();
      setIsOpen(false);
      onSuccess?.();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'Failed to link account. Please try again.'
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
          <DialogTitle>Link New Account</DialogTitle>
          <DialogDescription>
            Manually add an Indian bank account, credit card, or wallet to track
            its INR balance.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="grid gap-4 py-4"
        >
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="link-name" className="text-right">
              Name
            </Label>
            <div className="col-span-3">
              <Input
                id="link-name"
                {...register('name')}
                className={errors.name ? 'border-destructive' : ''}
                placeholder="e.g., HDFC Savings"
              />
              {errors.name && (
                <p className="text-destructive text-sm mt-1">
                  {errors.name.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="link-institution" className="text-right">
              Institution
            </Label>
            <div className="col-span-3">
              <Input
                id="link-institution"
                {...register('institution')}
                placeholder="e.g., HDFC Bank"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="link-type" className="text-right">
              Type
            </Label>
            <div className="col-span-3">
              <Controller
                name="account_type"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="link-type">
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
            <Label htmlFor="link-masked" className="text-right">
              Masked A/c
            </Label>
            <div className="col-span-3">
              <Input
                id="link-masked"
                {...register('masked_acc_number')}
                placeholder="e.g., XXXX1234"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="link-balance" className="text-right">
              Balance (₹)
            </Label>
            <div className="col-span-3">
              <Input
                id="link-balance"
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
              Link Account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
