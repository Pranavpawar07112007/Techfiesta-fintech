
'use server';
/**
 * @fileOverview An AI agent for awarding achievements to users.
 *
 * - awardAchievement - A function that handles awarding an achievement.
 * - AwardAchievementInput - The input type for the function.
 * - AwardAchievementOutput - The return type for the function.
 */

import { z } from 'genkit';
import {
  addDocInDb,
  getDocFromDb,
  mutateDb,
  queryCollectionFromDb,
  readDb,
  updateDocInDb,
} from '@/lib/local-db';

const AwardAchievementInputSchema = z.object({
  userId: z.string().describe('The ID of the user to award the achievement to.'),
  achievementId: z
    .string()
    .describe('The ID of the achievement to award (e.g., "first-transaction").'),
});
export type AwardAchievementInput = z.infer<typeof AwardAchievementInputSchema>;

const AwardAchievementOutputSchema = z.object({
  awarded: z
    .boolean()
    .describe(
      'Whether the achievement was newly awarded. False if the user already had it.'
    ),
});
export type AwardAchievementOutput = z.infer<
  typeof AwardAchievementOutputSchema
>;

/**
 * A server-side function to award an achievement to a user if they don't already have it.
 * This function directly interacts with Firestore using the Admin SDK.
 * @param input - The user ID and achievement ID.
 * @returns An object indicating if the achievement was newly awarded.
 */
export async function awardAchievement(
  input: AwardAchievementInput
): Promise<AwardAchievementOutput> {
  const { userId, achievementId } = input;
  try {
    const db = await readDb();
    const existing = queryCollectionFromDb(db, `users/${userId}/achievements`, [
      { type: 'where', field: 'achievementId', op: '==', value: achievementId },
    ]);

    if (existing.length > 0) {
      return { awarded: false };
    }

    const achievementSnap = getDocFromDb(db, `achievements/${achievementId}`);
    if (!achievementSnap.exists || !achievementSnap.data) {
      console.warn(`Achievement with ID "${achievementId}" not found.`);
      return { awarded: false };
    }
    const pointsToAward =
      typeof achievementSnap.data.points === 'number' ? achievementSnap.data.points : 0;

    await mutateDb((draft) => {
      addDocInDb(draft, `users/${userId}/achievements`, {
        userId,
        achievementId,
        dateEarned: new Date().toISOString(),
      });
      updateDocInDb(draft, `users/${userId}/profile/${userId}`, {
        points: { __op: 'increment', value: pointsToAward },
      });
    });

    return { awarded: true };
  } catch (error) {
    console.error(`Error in awardAchievement for user ${userId}, achievement ${achievementId}:`, error);
    // Re-throw to indicate failure to the calling server action
    throw new Error('Failed to process achievement award in the database.');
  }
}
