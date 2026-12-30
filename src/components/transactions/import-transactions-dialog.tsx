'use client';

import { useEffect, useState, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Badge } from '../ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ScrollArea } from '../ui/scroll-area';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck,
  FileText,
  Info,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { apiGet, apiUpload } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import { formatINR, type PdfIngestResponse } from '@/lib/supabase/types';

export type ParsedTransaction = {
  date: string;
  description: string;
  amount: number;
  category: string;
  bankTransactionId?: string;
};

interface ImportTransactionsDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  onSuccess?: () => void;
}

export function ImportTransactionsDialog({
  isOpen,
  setIsOpen,
  onSuccess,
}: ImportTransactionsDialogProps) {
  const { toast } = useToast();
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PdfIngestResponse | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void apiGet<{ accounts?: { id: string; name: string }[] }>('/api/v1/accounts')
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.accounts) ? res.accounts : [];
        setAccounts(list);
        if (list.length > 0 && !selectedAccountId) {
          setSelectedAccountId(list[0].id);
        }
      })
      .catch(() => {
        // Optional account linking still allows upload if accounts fail to load
      });
    return () => {
      active = false;
    };
  }, [isOpen, selectedAccountId]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;

    const lowerName = selected.name.toLowerCase();
    if (
      selected.type === 'application/pdf' ||
      lowerName.endsWith('.pdf') ||
      selected.type === 'text/csv' ||
      lowerName.endsWith('.csv')
    ) {
      setFile(selected);
      setError(null);
      setResult(null);
    } else {
      setFile(null);
      setError('Please upload a digital bank statement PDF or CSV file.');
    }
  };

  const handleUpload = async () => {
    if (!file) {
      setError('Please select a digital bank e-statement PDF.');
      return;
    }

    setIsUploading(true);
    setError(null);
    try {
      const isCsv = file.name.toLowerCase().endsWith('.csv');
      const formData = new FormData();
      formData.append('file', file);
      if (selectedAccountId) {
        formData.append('account_id', selectedAccountId);
      }
      if (!isCsv && pdfPassword.trim()) {
        formData.append('password', pdfPassword.trim());
      }

      const response = await apiUpload<
        PdfIngestResponse & {
          statement_type?: 'bank' | 'phonepe' | 'gpay';
          has_running_balance?: boolean;
          balance_updated?: boolean;
          new_balance?: number | null;
        }
      >(isCsv ? '/api/v1/ingest/csv' : '/api/v1/ingest/pdf', formData);
      setResult(response);

      const typeLabel =
        response.statement_type === 'phonepe'
          ? 'PhonePe UPI'
          : response.statement_type === 'gpay'
            ? 'Google Pay UPI'
            : isCsv
              ? 'Bank CSV'
              : 'Bank PDF';

      const balNote =
        response.balance_updated && response.new_balance != null
          ? ` Account balance synced to ${formatINR(response.new_balance)}.`
          : '';

      toast({
        title:
          response.has_running_balance === false
            ? `${typeLabel} Statement Imported`
            : response.reconciliation_passed
              ? `${typeLabel} Imported & Math Verified`
              : `${typeLabel} Imported (Check Reconciliation)`,
        description: `Detected ${typeLabel} and imported ${response.parsed_count} transaction(s).${balNote}`,
      });
      onSuccess?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to parse PDF. Scanned image PDFs are rejected for accuracy.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleClose = () => {
    setFile(null);
    setPdfPassword('');
    setIsUploading(false);
    setError(null);
    setResult(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
    setIsOpen(false);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Import Bank Statement (PDF or CSV)
            </DialogTitle>
            <DialogDescription>
              Supports digital bank e-statement PDFs (including password-protected)
              and CSV exports with PII scrubbing and running-balance verification.
            </DialogDescription>
        </DialogHeader>

        {!result ? (
          <div className="space-y-4 py-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1.5">
                <p className="font-semibold text-foreground">
                  Bank Statement (PDF / CSV)
                </p>
                <p className="text-emerald-700 dark:text-emerald-400">
                  + Complete: salary, EMIs, ATM, running balance &amp; math check
                </p>
                <p className="text-muted-foreground">
                  &minus; Messy/truncated merchant names; may require a PDF password
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1.5">
                <p className="font-semibold text-foreground">
                  UPI Statement (GPay / PhonePe PDF)
                </p>
                <p className="text-emerald-700 dark:text-emerald-400">
                  + Clean real merchant names, accurate categories, no password
                </p>
                <p className="text-muted-foreground">
                  &minus; UPI-only: misses salary, EMIs, ATM &amp; running balance
                </p>
              </div>
            </div>

            {accounts.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="pdf-target-account">Link to Account</Label>
                <Select
                  value={selectedAccountId}
                  onValueChange={setSelectedAccountId}
                >
                  <SelectTrigger id="pdf-target-account" name="account_id">
                    <SelectValue placeholder="Choose account for this statement" />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        {acc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <Button
              variant="outline"
              className="w-full h-24 border-dashed flex flex-col gap-2"
              onClick={() => pdfInputRef.current?.click()}
            >
              <Upload className="h-6 w-6 text-muted-foreground" />
              <span>
                {file
                  ? `Selected: ${file.name}`
                  : 'Select Bank Statement (PDF or CSV)'}
              </span>
            </Button>
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf,text/csv,.csv"
              className="hidden"
              onChange={handleFileChange}
            />

            {file && file.name.toLowerCase().endsWith('.pdf') && (
              <div className="space-y-1.5">
                <Label htmlFor="pdf-statement-password">
                  PDF Password (optional)
                </Label>
                <Input
                  id="pdf-statement-password"
                  name="pdf_password"
                  type="password"
                  placeholder="For encrypted statements (usually DOB or Customer ID)"
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  autoComplete="off"
                />
              </div>
            )}

            {file && (
              <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <FileCheck className="h-4 w-4 text-primary" />
                <span>
                  {file.name} ({(file.size / 1024).toFixed(1)} KB)
                </span>
              </div>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Import Error</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                onClick={() => void handleUpload()}
                disabled={!file || isUploading}
              >
                {isUploading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 h-4 w-4" />
                )}
                Parse &amp; Verify PDF
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {result.reconciliation_passed ? (
              <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <AlertTitle>
                  Math Verified: Opening + Credits - Debits = Closing Balance
                </AlertTitle>
                <AlertDescription>
                  Parsed {result.parsed_count} transaction(s) with zero
                  running-balance discrepancies. All rows are PII-scrubbed and
                  synced to your ledger.
                </AlertDescription>
              </Alert>
            ) : (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>
                  Reconciliation Warning ({result.mismatched_rows.length}{' '}
                  mismatched row(s))
                </AlertTitle>
                <AlertDescription>
                  Parsed {result.parsed_count} row(s), but{' '}
                  {result.mismatched_rows.length} row(s) failed the
                  running-balance proof (&gt; ₹0.05 difference). Please verify
                  against your statement.
                </AlertDescription>
              </Alert>
            )}

            <ScrollArea className="h-72 rounded-md border">
              <Table>
                <TableHeader className="sticky top-0 bg-muted">
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Scrubbed Narration</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.transactions.map((txn, idx) => (
                    <TableRow key={`${txn.date ?? txn.txn_timestamp ?? idx}-${idx}`}>
                      <TableCell className="whitespace-nowrap">
                        {(txn.txn_timestamp || txn.date || '').slice(0, 10)}
                      </TableCell>
                      <TableCell className="max-w-xs truncate font-mono text-xs">
                        {txn.narration_scrubbed ||
                          txn.merchant_normalized ||
                          txn.merchant_raw ||
                          '-'}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {txn.category || 'Uncategorized'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap font-medium">
                        {formatINR(Math.abs(Number(txn.amount)))}
                      </TableCell>
                    </TableRow>
                  ))}
                  {result.transactions.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className="text-center text-muted-foreground py-8"
                      >
                        No transaction rows returned in preview.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </ScrollArea>

            <DialogFooter>
              <Button variant="outline" onClick={() => setResult(null)}>
                Upload Another PDF
              </Button>
              <Button onClick={handleClose}>Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
