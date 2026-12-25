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
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, AlertTriangle, CheckCircle } from 'lucide-react';
import { resetLocalPassword } from '@/lib/local';
import { Alert, AlertDescription } from './ui/alert';

const forgotPasswordSchema = z.object({
  email: z.string().email('Please enter a valid email address.'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters.'),
});

type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

interface ForgotPasswordDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export function ForgotPasswordDialog({
  isOpen,
  setIsOpen,
}: ForgotPasswordDialogProps) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
  });

  const [formState, setFormState] = useState<{
    error?: string | null;
    success?: string | null;
  }>({});

  const onSubmit = async (data: ForgotPasswordFormData) => {
    setFormState({});
    try {
      await resetLocalPassword(data.email, data.newPassword);
      setFormState({
        success: `Password for ${data.email} has been reset. You can now log in with your new password.`,
      });
    } catch (error: any) {
      setFormState({
        error: error.message || 'Could not reset password.',
      });
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      setFormState({});
    }
    setIsOpen(open);
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Reset Your Password</DialogTitle>
          <DialogDescription>
            Enter your email address and a new password to reset your local account password.
          </DialogDescription>
        </DialogHeader>
        {formState.success ? (
          <div className="py-4">
            <Alert variant="default" className='border-green-500/50 text-green-700 dark:text-green-400'>
              <CheckCircle className="h-4 w-4" />
              <AlertDescription>{formState.success}</AlertDescription>
            </Alert>
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="email" className="text-right">
                Email
              </Label>
              <div className="col-span-3">
                <Input
                  id="email"
                  type="email"
                  {...register('email')}
                  className={errors.email ? 'border-destructive' : ''}
                  placeholder="m@example.com"
                />
                {errors.email && (
                  <p className="text-destructive text-sm mt-1">
                    {errors.email.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="newPassword" className="text-right">
                New Password
              </Label>
              <div className="col-span-3">
                <Input
                  id="newPassword"
                  type="password"
                  {...register('newPassword')}
                  className={errors.newPassword ? 'border-destructive' : ''}
                  placeholder="••••••••"
                />
                {errors.newPassword && (
                  <p className="text-destructive text-sm mt-1">
                    {errors.newPassword.message}
                  </p>
                )}
              </div>
            </div>

            {formState.error && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{formState.error}</AlertDescription>
              </Alert>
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
                Reset Password
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
