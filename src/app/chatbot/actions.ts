'use server';

export interface ChatHistoryTurn {
  user: string;
  model: string;
}

export interface ChatAdvisorResponse {
  reply?: string;
  tools_invoked?: string[];
  error?: string;
}

/**
 * Clean FastAPI proxy action for POST /api/v1/chat (zero Firebase/Genkit imports).
 * Client components normally call FastAPI directly with the user's Bearer JWT;
 * this Server Action acts as a safe server-side fallback during development.
 */
export async function sendAdvisorMessageAction(
  message: string,
  history: ChatHistoryTurn[] = []
): Promise<ChatAdvisorResponse> {
  const trimmed = message.trim();
  if (!trimmed) {
    return { error: 'Message cannot be empty.' };
  }

  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL?.replace(/\/$/, '');
  if (!fastapiUrl) {
    return {
      error:
        'FastAPI backend URL is not configured (set NEXT_PUBLIC_FASTAPI_URL).',
    };
  }

  try {
    const res = await fetch(`${fastapiUrl}/api/v1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: trimmed, history }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const text = await res.text();
      return { error: text || `AI Advisor returned HTTP ${res.status}.` };
    }

    const data: { reply?: string; tools_invoked?: string[] } = await res.json();
    return {
      reply: data.reply || 'No response returned by AI Advisor.',
      tools_invoked: Array.isArray(data.tools_invoked)
        ? data.tools_invoked
        : [],
    };
  } catch {
    return {
      error:
        'Could not reach the Python FastAPI AI Advisor. Please verify backend is running on port 8000.',
    };
  }
}
