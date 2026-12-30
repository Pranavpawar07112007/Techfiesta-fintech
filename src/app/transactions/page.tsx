'use client';

import { useState, useMemo } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  PlusCircle,
  Trash2,
  Pencil,
  FilterX,
  FileDown,
  ShieldCheck,
  Upload,
  FileText,
  AlertTriangle,
  Repeat,
  RefreshCw,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AddTransactionDialog } from '@/components/transactions/add-transaction-dialog';
import { EditTransactionDialog } from '@/components/transactions/edit-transaction-dialog';
import { DeleteTransactionDialog } from '@/components/transactions/delete-transaction-dialog';
import { DeleteMultipleTransactionsDialog } from '@/components/transactions/delete-multiple-transactions-dialog';
import { BulkEditCategoryDialog } from '@/components/transactions/bulk-edit-category-dialog';
import { CreateRuleDialog } from '@/components/transactions/create-rule-dialog';
import { ImportTransactionsDialog } from '@/components/transactions/import-transactions-dialog';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import {
  FINSAATHI_CATEGORIES,
  formatINR,
  type AccountRow,
  type FeedbackResponse,
  type TransactionRow,
} from '@/lib/supabase/types';

export type Transaction = TransactionRow;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const NEEDS_REVIEW_THRESHOLD = 0.72;
const PAGE_SIZE = 50;

export default function TransactionsPage() {
  const { toast } = useToast();
  const {
    data: transactions,
    isLoading,
    error: transactionsError,
    refresh: refreshTransactions,
  } = useRealtimeTable<TransactionRow>('transactions', {
    column: 'txn_timestamp',
    ascending: false,
  });
  const { data: accounts, isLoading: isLoadingAccounts } =
    useRealtimeTable<AccountRow>('accounts');

  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeleteMultipleDialogOpen, setIsDeleteMultipleDialogOpen] =
    useState(false);
  const [isBulkEditDialogOpen, setIsBulkEditDialogOpen] = useState(false);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isCreateRuleDialogOpen, setIsCreateRuleDialogOpen] = useState(false);
  const [ruleContext, setRuleContext] = useState<{
    transactions: TransactionRow[];
    category: string;
  } | null>(null);
  const [selectedTransaction, setSelectedTransaction] =
    useState<TransactionRow | null>(null);
  const [updatingTxnId, setUpdatingTxnId] = useState<string | null>(null);

  // Bulk selection state
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Default to "all" so ReBIT 180-day seeded history is immediately visible
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterAccount, setFilterAccount] = useState<string>('all');
  const [filterReviewOnly, setFilterReviewOnly] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const accountsMap = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc.name])),
    [accounts]
  );

  const { availableYears, availableCategories, needsReviewCount } =
    useMemo(() => {
      const years = new Set<string>();
      const categories = new Set<string>(FINSAATHI_CATEGORIES);
      let reviewCount = 0;

      for (const t of transactions) {
        const dateStr = (t.txn_timestamp || '').slice(0, 10);
        if (dateStr.length >= 4) years.add(dateStr.slice(0, 4));
        if (t.category) categories.add(t.category);
        if (
          t.category_confidence != null &&
          Number(t.category_confidence) < NEEDS_REVIEW_THRESHOLD
        ) {
          reviewCount += 1;
        }
      }

      return {
        availableYears: Array.from(years).sort((a, b) => Number(b) - Number(a)),
        availableCategories: Array.from(categories).sort(),
        needsReviewCount: reviewCount,
      };
    }, [transactions]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const dateStr = (t.txn_timestamp || '').slice(0, 10);
      const yearStr = dateStr.slice(0, 4);
      const monthIndex =
        dateStr.length >= 7 ? String(Number(dateStr.slice(5, 7)) - 1) : '';

      const yearMatch = filterYear === 'all' || yearStr === filterYear;
      const monthMatch = filterMonth === 'all' || monthIndex === filterMonth;
      const categoryMatch =
        filterCategory === 'all' || t.category === filterCategory;
      const typeMatch = filterType === 'all' || t.txn_type === filterType;
      const accountMatch =
        filterAccount === 'all' || t.account_id === filterAccount;
      const reviewMatch =
        !filterReviewOnly ||
        (t.category_confidence != null &&
          Number(t.category_confidence) < NEEDS_REVIEW_THRESHOLD);

      return (
        yearMatch &&
        monthMatch &&
        categoryMatch &&
        typeMatch &&
        accountMatch &&
        reviewMatch
      );
    });
  }, [
    transactions,
    filterYear,
    filterMonth,
    filterCategory,
    filterType,
    filterAccount,
    filterReviewOnly,
  ]);

  const selectedTransactions = useMemo(
    () => transactions.filter((t) => selectedIds.has(t.id)),
    [transactions, selectedIds]
  );

  const clearFilters = () => {
    setFilterYear('all');
    setFilterMonth('all');
    setFilterCategory('all');
    setFilterType('all');
    setFilterAccount('all');
    setFilterReviewOnly(false);
  };

  const handleQuickCategoryChange = async (
    txn: TransactionRow,
    newCategory: string
  ) => {
    if (!newCategory || newCategory === txn.category) return;
    setUpdatingTxnId(txn.id);
    try {
      await apiPost<FeedbackResponse>('/api/v1/ml/feedback', {
        merchant_name:
          txn.merchant_normalized || txn.merchant_name || txn.merchant_raw || txn.description || 'UNKNOWN',
        category: newCategory,
      });
      toast({
        title: 'Rule Learned',
        description:
          'Tier-1 rule learned — future transactions from this merchant will auto-tag',
      });
      await refreshTransactions();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Update Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not save category feedback.',
      });
    } finally {
      setUpdatingTxnId(null);
    }
  };

  const toggleSelectionMode = () => {
    setIsSelectionMode((prev) => !prev);
    setSelectedIds(new Set());
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(filteredTransactions.map((t) => t.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleRowSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const downloadCSV = () => {
    if (filteredTransactions.length === 0) return;
    const headers = [
      'id',
      'date',
      'merchant_normalized',
      'narration_scrubbed',
      'txn_type',
      'mode',
      'amount',
      'category',
      'category_source',
      'category_confidence',
    ];
    const rows = [
      headers.join(','),
      ...filteredTransactions.map((row) =>
        [
          row.id,
          (row.txn_timestamp || '').slice(0, 10),
          `"${(row.merchant_normalized || '').replace(/"/g, '""')}"`,
          `"${(row.narration_scrubbed || '').replace(/"/g, '""')}"`,
          row.txn_type,
          row.mode,
          row.amount,
          `"${(row.category || '').replace(/"/g, '""')}"`,
          row.category_source ?? '',
          row.category_confidence ?? '',
        ].join(',')
      ),
    ];

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'finsaathi_transactions.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadPDF = () => {
    if (filteredTransactions.length === 0) {
      toast({
        variant: 'destructive',
        title: 'No Transactions',
        description: 'No transactions match the current filters.',
      });
      return;
    }

    const doc = new jsPDF();
    doc.setFontSize(20);
    doc.text('FinSaathi Transaction Report', 14, 20);
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toLocaleDateString('en-IN')}`, 14, 28);
    doc.text(
      `Rows: ${filteredTransactions.length} (PII-scrubbed narrations)`,
      14,
      34
    );

    const tableData = filteredTransactions.map((t) => [
      (t.txn_timestamp || '').slice(0, 10),
      t.narration_scrubbed || t.merchant_normalized,
      t.category,
      t.txn_type,
      `INR ${Math.abs(Number(t.amount)).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
    ]);

    autoTable(doc, {
      startY: 42,
      head: [['Date', 'Scrubbed Narration', 'Category', 'Type', 'Amount']],
      body: tableData,
      theme: 'striped',
    });
    doc.save('finsaathi_transactions.pdf');
  };

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5">
                <CardTitle className="text-xl font-semibold tracking-tight">
                  Transactions
                </CardTitle>
                <CardDescription>
                  Account, card, and UPI details are masked automatically.
                  Update any category to save a rule for that merchant.
                </CardDescription>
              </div>
              {needsReviewCount > 0 && (
                <Button
                  variant={filterReviewOnly ? 'default' : 'outline'}
                  size="sm"
                  className={
                    filterReviewOnly
                      ? ''
                      : 'border-amber-500/60 text-amber-700 dark:text-amber-400'
                  }
                  onClick={() => setFilterReviewOnly((prev) => !prev)}
                >
                  <AlertTriangle className="mr-2 h-4 w-4" />
                  Needs Review ({needsReviewCount})
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap pt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsImportDialogOpen(true)}
              >
                <Upload className="mr-2 h-4 w-4" />
                Import Bank PDF
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshTransactions()}
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                Refresh
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    <FileDown className="mr-2 h-4 w-4" />
                    Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onClick={downloadCSV}>
                    <FileText className="mr-2 h-4 w-4" />
                    As CSV
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={downloadPDF}>
                    <FileText className="mr-2 h-4 w-4" />
                    As PDF
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {isSelectionMode ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsBulkEditDialogOpen(true)}
                    disabled={selectedIds.size === 0}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit Category ({selectedIds.size})
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setIsDeleteMultipleDialogOpen(true)}
                    disabled={selectedIds.size === 0}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete ({selectedIds.size})
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={toggleSelectionMode}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={toggleSelectionMode}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Select
                  </Button>
                  <Button size="sm" onClick={() => setIsAddDialogOpen(true)}>
                    <PlusCircle className="mr-2 h-4 w-4" />
                    Add Transaction
                  </Button>
                </>
              )}
            </div>

            <div className="pt-6 grid grid-cols-2 md:grid-cols-6 gap-3">
              <Select value={filterYear} onValueChange={setFilterYear}>
                <SelectTrigger id="txn-filter-year" name="year" aria-label="Filter by year">
                  <SelectValue placeholder="Year" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Years</SelectItem>
                  {availableYears.map((year) => (
                    <SelectItem key={year} value={year}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterMonth} onValueChange={setFilterMonth}>
                <SelectTrigger id="txn-filter-month" name="month" aria-label="Filter by month">
                  <SelectValue placeholder="Month" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Months</SelectItem>
                  {MONTHS.map((month, idx) => (
                    <SelectItem key={month} value={String(idx)}>
                      {month}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterAccount} onValueChange={setFilterAccount}>
                <SelectTrigger id="txn-filter-account" name="account" aria-label="Filter by account">
                  <SelectValue placeholder="Account" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Accounts</SelectItem>
                  {accounts.map((acc) => (
                    <SelectItem key={acc.id} value={acc.id}>
                      {acc.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterCategory} onValueChange={setFilterCategory}>
                <SelectTrigger id="txn-filter-category" name="category" aria-label="Filter by category">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {availableCategories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterType} onValueChange={setFilterType}>
                <SelectTrigger id="txn-filter-type" name="type" aria-label="Filter by type">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="DEBIT">Debit</SelectItem>
                  <SelectItem value="CREDIT">Credit</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className="col-span-2 md:col-span-1"
                onClick={clearFilters}
              >
                <FilterX className="mr-2 h-4 w-4" />
                Clear
              </Button>
            </div>
          </CardHeader>

          <CardContent className="w-full overflow-x-auto">
            {transactionsError && (
              <Alert variant="destructive" className="mb-4">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{transactionsError}</AlertDescription>
              </Alert>
            )}

            <Table>
              <TableHeader>
                <TableRow>
                  {isSelectionMode && (
                    <TableHead className="w-12">
                      <Checkbox
                        onCheckedChange={(checked) =>
                          handleSelectAll(Boolean(checked))
                        }
                        checked={
                          selectedIds.size > 0 &&
                          selectedIds.size === filteredTransactions.length
                        }
                        aria-label="Select all rows"
                      />
                    </TableHead>
                  )}
                  <TableHead>Merchant</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading || isLoadingAccounts ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <TableRow key={i}>
                      {isSelectionMode && (
                        <TableCell>
                          <Skeleton className="h-5 w-5" />
                        </TableCell>
                      )}
                      <TableCell>
                        <Skeleton className="h-5 w-44" />
                        <Skeleton className="h-4 w-64 mt-1" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-24" />
                      </TableCell>
                      <TableCell className="text-right">
                        <Skeleton className="h-5 w-20 ml-auto" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-7 w-36" />
                      </TableCell>
                      <TableCell className="text-right">
                        <Skeleton className="h-8 w-20 ml-auto" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : filteredTransactions.length > 0 ? (
                  filteredTransactions
                    .slice(
                      (Math.min(
                        currentPage,
                        Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE))
                      ) -
                        1) *
                        PAGE_SIZE,
                      Math.min(
                        currentPage,
                        Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE))
                      ) * PAGE_SIZE
                    )
                    .map((txn) => {
                    const confidence =
                      txn.category_confidence != null
                        ? Number(txn.category_confidence)
                        : null;
                    const needsReview =
                      confidence !== null &&
                      confidence < NEEDS_REVIEW_THRESHOLD;
                    const isDebit =
                      txn.txn_type === 'DEBIT' ||
                      txn.transaction_type === 'expense';

                    return (
                      <TableRow
                        key={txn.id}
                        data-state={
                          selectedIds.has(txn.id) ? 'selected' : undefined
                        }
                      >
                        {isSelectionMode && (
                          <TableCell>
                            <Checkbox
                              checked={selectedIds.has(txn.id)}
                              onCheckedChange={(checked) =>
                                handleRowSelect(txn.id, Boolean(checked))
                              }
                              aria-label={`Select transaction ${txn.id}`}
                            />
                          </TableCell>
                        )}
                        <TableCell className="min-w-[200px]">
                          <span className="font-medium">
                            {(() => {
                              const raw = String(
                                txn.narration_scrubbed ||
                                  txn.description ||
                                  txn.merchant_normalized ||
                                  txn.merchant_name ||
                                  txn.merchant_raw ||
                                  'UNKNOWN'
                              );
                              const upiMatch = raw.match(
                                /UPI\s*\/\s*(?:DR|CR)\s*\/\s*[^/\s]+\s*\/\s*([^/]+)/i
                              );
                              if (upiMatch && upiMatch[1] && !/MASKED/i.test(upiMatch[1])) {
                                return upiMatch[1].trim().toUpperCase();
                              }
                              const cleaned = String(
                                txn.merchant_normalized ||
                                  txn.merchant_name ||
                                  txn.merchant_raw ||
                                  raw
                              )
                                .replace(/\[?MASKED[_\s][A-Z]+\]?/gi, ' ')
                                .replace(/^\s*\d{1,2}\s*[/-]?\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?\s*/g, '')
                                .replace(/\b(?:DEP|WDL|TFR|UPI|DR|CR|NEFT|IMPS|ACH|NACH|PAYM|PAYTMQR\w*|GPAY\w*|VYAPAR\w*|SBIN|YESB|UTIB|HDFC|ICIC|KKBK|CNRB|BARB|PUNB|AIRP|PYTM)\b/gi, ' ')
                                .replace(/\b(?:AT|BRANCH)\s+[A-Z0-9\s\-]+$/i, '')
                                .replace(/\s+/g, ' ')
                                .trim();
                              return cleaned ? cleaned.toUpperCase() : 'TRANSACTION';
                            })()}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                          {(txn.txn_timestamp || '').slice(0, 10)}
                        </TableCell>
                        <TableCell
                          translate="no"
                          className={`notranslate text-right whitespace-nowrap font-medium tabular-nums ${isDebit
                            ? 'text-foreground'
                            : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                        >
                          {isDebit ? '-' : '+'}
                          {formatINR(Math.abs(Number(txn.amount)))}
                        </TableCell>
                        <TableCell className="min-w-[200px]">
                          <div className="flex flex-col gap-1.5">
                            <Select
                              value={txn.category}
                              disabled={updatingTxnId === txn.id}
                              onValueChange={(value) => {
                                if (value === '__custom__') {
                                  const entered = window.prompt(
                                    `Enter a custom category for "${txn.merchant_normalized || txn.merchant_raw || 'this merchant'}" (will be remembered as a Tier-1 rule):`
                                  );
                                  const cleaned = entered?.trim();
                                  if (cleaned) {
                                    void handleQuickCategoryChange(txn, cleaned);
                                  }
                                  return;
                                }
                                void handleQuickCategoryChange(txn, value);
                              }}
                            >
                              <SelectTrigger
                                className="h-8 text-xs"
                                aria-label={`Category for ${txn.merchant_normalized || txn.merchant_raw || txn.id}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {availableCategories.map((cat) => (
                                  <SelectItem key={cat} value={cat}>
                                    {cat}
                                  </SelectItem>
                                ))}
                                <SelectItem
                                  value="__custom__"
                                  className="font-medium text-primary"
                                >
                                  + Custom category (remember rule)...
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {needsReview ? (
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                  <span className="h-1.5 w-1.5 rounded-full bg-amber-600 dark:bg-amber-500" />
                                  Needs Review
                                  {confidence !== null
                                    ? ` · ${Math.round(confidence * 100)}%`
                                    : ''}
                                </span>
                              ) : (
                                confidence !== null && (
                                  <span className="text-[11px] text-muted-foreground tabular-nums">
                                    {txn.category_source === 'rule'
                                      ? 'Rule'
                                      : 'Auto'}{' '}
                                    &middot; {Math.round(confidence * 100)}%
                                  </span>
                                )
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          {!isSelectionMode && (
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Create Tier-1 rule"
                                onClick={() => {
                                  setRuleContext({
                                    transactions: [txn],
                                    category: txn.category,
                                  });
                                  setIsCreateRuleDialogOpen(true);
                                }}
                              >
                                <ShieldCheck className="h-4 w-4 text-primary" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => {
                                  setSelectedTransaction(txn);
                                  setIsEditDialogOpen(true);
                                }}
                                aria-label="Edit transaction"
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => {
                                  setSelectedTransaction(txn);
                                  setIsDeleteDialogOpen(true);
                                }}
                                aria-label="Delete transaction"
                              >
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={isSelectionMode ? 6 : 5}
                      className="text-center h-28 text-muted-foreground"
                    >
                      {transactions.length === 0
                        ? 'No transactions yet. Connect ReBIT v2.0 on Accounts & Sync or import a bank statement PDF.'
                        : 'No transactions match your current filters.'}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>

            {filteredTransactions.length > PAGE_SIZE && (() => {
              const totalPages = Math.max(
                1,
                Math.ceil(filteredTransactions.length / PAGE_SIZE)
              );
              const safePage = Math.min(currentPage, totalPages);
              const startIdx = (safePage - 1) * PAGE_SIZE + 1;
              const endIdx = Math.min(
                safePage * PAGE_SIZE,
                filteredTransactions.length
              );
              return (
                <div className="mt-4 flex flex-col gap-2 border-t pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                  <span className="tabular-nums">
                    Showing {startIdx.toLocaleString('en-IN')}–
                    {endIdx.toLocaleString('en-IN')} of{' '}
                    {filteredTransactions.length.toLocaleString('en-IN')}{' '}
                    transactions
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="tabular-nums px-1">
                      Page {safePage} of {totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setCurrentPage((p) => Math.min(totalPages, p + 1))
                      }
                    >
                      Next
                    </Button>
                  </div>
                </div>
              );
            })()}
          </CardContent>
        </Card>
      </main>

      <AddTransactionDialog
        isOpen={isAddDialogOpen}
        setIsOpen={setIsAddDialogOpen}
        accounts={accounts}
        onSuccess={() => void refreshTransactions()}
      />
      <EditTransactionDialog
        isOpen={isEditDialogOpen}
        setIsOpen={setIsEditDialogOpen}
        transaction={selectedTransaction}
        accounts={accounts}
        onSuccess={() => void refreshTransactions()}
      />
      <DeleteTransactionDialog
        isOpen={isDeleteDialogOpen}
        setIsOpen={setIsDeleteDialogOpen}
        transaction={selectedTransaction}
        onSuccess={() => void refreshTransactions()}
      />
      <DeleteMultipleTransactionsDialog
        isOpen={isDeleteMultipleDialogOpen}
        setIsOpen={setIsDeleteMultipleDialogOpen}
        transactions={selectedTransactions}
        onConfirm={() => {
          setIsSelectionMode(false);
          setSelectedIds(new Set());
          void refreshTransactions();
        }}
      />
      <ImportTransactionsDialog
        isOpen={isImportDialogOpen}
        setIsOpen={setIsImportDialogOpen}
        onSuccess={() => void refreshTransactions()}
      />
      <BulkEditCategoryDialog
        isOpen={isBulkEditDialogOpen}
        setIsOpen={setIsBulkEditDialogOpen}
        transactions={selectedTransactions}
        onConfirm={(newCategory) => {
          toast({
            title: 'Transactions Updated',
            description: `${selectedTransactions.length} transaction(s) categorized as "${newCategory}".`,
            action: (
              <ToastAction
                altText="Create a Tier-1 rule"
                onClick={() => {
                  setRuleContext({
                    transactions: selectedTransactions,
                    category: newCategory,
                  });
                  setIsCreateRuleDialogOpen(true);
                }}
              >
                Create Rule
              </ToastAction>
            ),
          });
          setIsSelectionMode(false);
          setSelectedIds(new Set());
          void refreshTransactions();
        }}
      />
      <CreateRuleDialog
        isOpen={isCreateRuleDialogOpen}
        setIsOpen={setIsCreateRuleDialogOpen}
        transactions={ruleContext?.transactions ?? []}
        newCategory={ruleContext?.category ?? ''}
        onSuccess={() => void refreshTransactions()}
      />
    </div>
  );
}
