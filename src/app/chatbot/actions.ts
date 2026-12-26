'use server';

/**
 * Legacy Genkit chatbot server action removed during Stage 1 pruning.
 * TODO (Ved - Prompt 16): Wire /chatbot directly to POST /api/v1/chat via src/lib/api-client.ts.
 */
export async function legacyChatbotNotice(): Promise<{ migrated: true }> {
  return { migrated: true };
}
