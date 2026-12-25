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

interface DeleteMultipleTransactionsDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  transactions: TransactionRow[];
  onConfirm: () => void;
}

export function DeleteMultipleTransactionsDialog({
  isOpen,
  setIsOpen,
  transactions,
  onConfirm,
}: DeleteMultipleTransactionsDialogProps) {
  const { toast } = useToast();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (transactions.length === 0) return;

    setIsDeleting(true);
    try {
      const results = await Promise.allSettled(
        transactions.map((txn) => apiDelete(`/api/v1/transactions/${txn.id}`))
      );
      const failedCount = results.filter((r) => r.status === 'rejected').length;
      const deletedCount = transactions.length - failedCount;

      if (failedCount === 0) {
        toast({
          title: 'Transactions Deleted',
          description: `${deletedCount} transaction(s) have been deleted.`,
        });
      } else {
        toast({
          variant: 'destructive',
          title: 'Partial Delete',
          description: `Deleted ${deletedCount}, failed to delete ${failedCount}.`,
        });
      }

      onConfirm();
      setIsOpen(false);
    } catch {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Could not delete selected transactions.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={setIsOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Selected Transactions?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone. This will permanently delete{' '}
            {transactions.length} selected transaction(s).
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
