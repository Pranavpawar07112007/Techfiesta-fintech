'use client';

import { useState } from 'react';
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
import { Loader2 } from 'lucide-react';
import { apiDelete } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import type { TransactionRow } from '@/lib/supabase/types';

interface DeleteTransactionDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  transaction: TransactionRow | null;
  onSuccess?: () => void;
}

export function DeleteTransactionDialog({
  isOpen,
  setIsOpen,
  transaction,
  onSuccess,
}: DeleteTransactionDialogProps) {
  const { toast } = useToast();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!transaction) return;
    setIsDeleting(true);
    try {
      await apiDelete(`/api/v1/transactions/${transaction.id}`);
      toast({
        title: 'Transaction Deleted',
        description: 'The transaction has been removed from your ledger.',
      });
      setIsOpen(false);
      onSuccess?.();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Delete Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not delete the transaction.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={setIsOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Transaction?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone. This will permanently delete &quot;
            {transaction?.merchant_normalized || transaction?.merchant_raw}
            &quot;.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => void handleDelete()}
            disabled={isDeleting}
            className="bg-destructive hover:bg-destructive/90"
          >
            {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
