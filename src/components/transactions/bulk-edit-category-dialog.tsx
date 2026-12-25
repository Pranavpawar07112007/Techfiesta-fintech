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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Loader2 } from 'lucide-react';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import {
  FINSAATHI_CATEGORIES,
  type FeedbackResponse,
  type TransactionRow,
} from '@/lib/supabase/types';

interface BulkEditCategoryDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  transactions: TransactionRow[];
  availableCategories?: string[];
  onConfirm: (newCategory: string) => void;
}

export function BulkEditCategoryDialog({
  isOpen,
  setIsOpen,
  transactions,
  onConfirm,
}: BulkEditCategoryDialogProps) {
  const { toast } = useToast();
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCategory) {
      setFormError('Please select a category.');
      return;
    }
    if (transactions.length === 0) return;

    setIsSubmitting(true);
    setFormError(null);
    try {
      const seenMerchants = new Set<string>();
      for (const txn of transactions) {
        const merchant = (txn.merchant_normalized || txn.merchant_raw).trim();
        if (!merchant || seenMerchants.has(merchant)) continue;
        seenMerchants.add(merchant);
        await apiPost<FeedbackResponse>('/api/v1/ml/feedback', {
          transaction_id: txn.id,
          merchant_normalized: merchant,
          corrected_category: selectedCategory,
        });
      }

      toast({
        title: 'Tier-1 Rules Saved',
        description:
          'Tier-1 rule learned — future transactions from this merchant will auto-tag',
      });
      onConfirm(selectedCategory);
      setSelectedCategory('');
      setIsOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to update selected transactions.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setSelectedCategory('');
      setFormError(null);
    }
    setIsOpen(open);
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Bulk Edit Category</DialogTitle>
          <DialogDescription>
            Re-categorize {transactions.length} selected transaction(s) and
            save Tier-1 merchant rules automatically.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4 py-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="bulk-category" className="text-right">
              Category
            </Label>
            <div className="col-span-3">
              <Select
                onValueChange={setSelectedCategory}
                value={selectedCategory}
              >
                <SelectTrigger id="bulk-category">
                  <SelectValue placeholder="Select category..." />
                </SelectTrigger>
                <SelectContent>
                  {FINSAATHI_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {category}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
            <Button type="submit" disabled={isSubmitting || !selectedCategory}>
              {isSubmitting && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Apply &amp; Learn Rules
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
