export type AccountType = 'checking' | 'savings' | 'credit' | 'wallet';
export type TxnType = 'DEBIT' | 'CREDIT';
export type SubscriptionCadence = 'weekly' | 'monthly' | 'yearly';

export const FINSAATHI_CATEGORIES = [
  'Food & Dining',
  'Transportation',
  'Shopping & Retail',
  'Entertainment & Recreation',
  'Healthcare & Medical',
  'Utilities & Services',
  'Financial Services',
  'Housing & Rent',
  'Income',
  'Transfers & Others',
] as const;

export type FinSaathiCategory = (typeof FINSAATHI_CATEGORIES)[number];

export interface ProfileRow {
  id?: string;
  user_id?: string;
  full_name?: string | null;
  currency?: string;
  monthly_income_estimate: number | null;
  liquidity_buffer_target: number;
  webhook_secret: string | null;
  created_at: string;
  updated_at?: string;
}

export interface AccountRow {
  id: string;
  user_id: string;
  name: string;
  institution: string | null;
  account_type: AccountType;
  masked_acc_number: string | null;
  linked_acc_ref: string | null;
  balance: number;
  currency: string;
  updated_at: string;
}

export interface TransactionRow {
  id: string;
  user_id: string;
  account_id: string | null;
  external_txn_id?: string | null;
  dedupe_hash?: string | null;
  description?: string | null;
  merchant_name?: string | null;
  transaction_type?: 'income' | 'expense' | 'transfer' | string | null;
  payment_method?: string | null;
  source?: string | null;
  metadata?: Record<string, unknown> | null;
  txn_type: TxnType;
  mode: string;
  amount: number;
  current_balance?: number | null;
  merchant_raw: string;
  merchant_normalized: string;
  narration_scrubbed: string;
  category: string;
  category_confidence: number | null;
  category_source: string | null;
  is_recurring: boolean;
  txn_timestamp: string;
  created_at: string;
}

export interface MerchantRuleRow {
  id: string;
  user_id: string;
  merchant_pattern: string;
  category: string;
  created_at: string;
}

export interface SubscriptionRow {
  id: string;
  user_id: string;
  merchant_name?: string;
  frequency?: 'weekly' | 'monthly' | 'quarterly' | 'annual' | string;
  next_expected_at?: string | null;
  last_transaction_at?: string | null;
  currency?: string;
  merchant_normalized: string;
  cadence: SubscriptionCadence;
  avg_amount: number;
  amount_cv: number;
  billing_day: number;
  next_due_date: string;
  status: string;
  is_emi?: boolean;
  created_at: string;
}

export interface AccountsApiResponse {
  accounts: AccountRow[];
  profile: {
    liquidity_buffer_target: number;
    monthly_income_estimate?: number | null;
    webhook_secret: string | null;
  };
}

export interface CategorizeResponse {
  merchant_normalized: string;
  category: string;
  confidence: number;
  source: 'rule' | 'tfidf';
  needs_review: boolean;
}

export interface FeedbackRequest {
  transaction_id?: string | null;
  merchant_normalized: string;
  corrected_category: string;
}

export interface FeedbackResponse {
  rule_saved: boolean;
  updated_count: number;
}

export interface RecurringItem {
  merchant_normalized: string;
  cadence: SubscriptionCadence;
  avg_amount: number;
  amount_cv: number;
  billing_day: number;
  next_due_date: string;
  is_emi: boolean;
}

export interface RecurringResponse {
  items: RecurringItem[];
}

export interface RebitDemoResponse {
  account_id: string;
  inserted_txns: number;
  recurring_detected: number;
  health_score?: number;
}

export interface PdfIngestResponse {
  parsed_count: number;
  reconciliation_passed: boolean;
  mismatched_rows: Array<Record<string, unknown>>;
  transactions: Array<{
    date?: string;
    txn_timestamp?: string;
    merchant_raw?: string;
    merchant_normalized?: string;
    narration_scrubbed?: string;
    amount: number;
    txn_type?: TxnType;
    category?: string;
    category_confidence?: number | null;
    current_balance?: number | null;
  }>;
}

export interface GmailSyncResponse {
  synced_count: number;
  duplicates_skipped: number;
  categories_assigned?: Record<string, number> | string[];
}

export interface SmsWebhookResponse {
  status: 'ingested' | 'duplicate';
  transaction_id: string | null;
  category: string;
  scrubbed_narration: string;
}

export function formatINR(amount: number, maximumFractionDigits = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits,
  }).format(safe);
}

export function getFastApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_FASTAPI_URL?.trim();
  if (!raw) {
    throw new Error(
      'NEXT_PUBLIC_FASTAPI_URL is not configured. Add it to .env.local before calling the backend API.'
    );
  }
  return raw.replace(/\/+$/, '');
}
