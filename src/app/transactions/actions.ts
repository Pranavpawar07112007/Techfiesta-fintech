'use server';

/**
 * Legacy Genkit server actions have been removed as part of the FT-05 migration.
 * All categorization, Tier-1 rule learning, and PDF bank statement extraction
 * now run directly against the FastAPI backend via src/lib/api-client.ts using
 * the user's Supabase Bearer JWT (RLS-enforced).
 */

export async function legacyTransactionsActionsNotice(): Promise<{
  migrated: true;
  endpoints: readonly string[];
}> {
  return {
    migrated: true,
    endpoints: [
      '/api/v1/transactions',
      '/api/v1/ml/categorize',
      '/api/v1/ml/feedback',
      '/api/v1/ingest/pdf',
    ],
  };
}
