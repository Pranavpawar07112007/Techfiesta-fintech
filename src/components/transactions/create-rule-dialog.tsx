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
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import {
  FINSAATHI_CATEGORIES,
  type FeedbackResponse,
  type TransactionRow,
} from '@/lib/supabase/types';

interface CreateRuleDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  transactions: TransactionRow[];
  newCategory: string;
  onSuccess?: () => void;
}

export function CreateRuleDialog({
  isOpen,
  setIsOpen,
  transactions,
  newCategory,
  onSuccess,
}: CreateRuleDialogProps) {
  const { toast } = useToast();
  const [merchantPattern, setMerchantPattern] = useState('');
  const [category, setCategory] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const firstTxn = transactions[0];
      setMerchantPattern(
        firstTxn?.merchant_normalized || firstTxn?.merchant_raw || ''
      );
      setCategory(newCategory || firstTxn?.category || '');
      setError(null);
    }
  }, [isOpen, transactions, newCategory]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = merchantPattern.trim().toUpperCase();
    if (!pattern || !category) {
      setError('Both merchant pattern and category are required.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const res = await apiPost<FeedbackResponse>('/api/v1/ml/feedback', {
        transaction_id: transactions[0]?.id ?? null,
        merchant_normalized: pattern,
        corrected_category: category,
      });

      toast({
        title: 'Tier-1 Rule Learned',
        description: `Tier-1 rule learned — future transactions from this merchant will auto-tag (${res.updated_count} row(s) backfilled).`,
      });
      setIsOpen(false);
      onSuccess?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save Tier-1 rule.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Create Tier-1 Merchant Rule
          </DialogTitle>
          <DialogDescription>
            Matching merchants bypass ML inference immediately with 100%
            confidence and backfill existing ledger rows.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleConfirm(e)} className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="rule-merchant">Normalized Merchant Pattern</Label>
            <Input
              id="rule-merchant"
              value={merchantPattern}
              onChange={(e) => setMerchantPattern(e.target.value)}
              placeholder="e.g., SWIGGY"
              className="font-mono uppercase"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rule-category">Target Category</Label>
            <Select onValueChange={setCategory} value={category}>
              <SelectTrigger id="rule-category">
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
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || !merchantPattern.trim() || !category}
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Tier-1 Rule
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
