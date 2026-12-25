'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Sparkles } from 'lucide-react';
import { AnimatedSection } from '@/components/animated-section';

export default function ChatbotPage() {
  // TODO (Ved - Prompt 16): Wire unified AI Advisor UI to POST /api/v1/chat with
  // ?prompt=... deep-link support, proactive insight chips, and green tools_invoked pills.
  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <AnimatedSection>
          <Card className="min-h-[60vh]">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" />
                FinSaathi AI Advisor
                <Badge variant="outline">Pending Prompt 16</Badge>
              </CardTitle>
              <CardDescription>
                Legacy Firebase/Genkit chatbot removed cleanly during Stage 1
                pruning. This route will connect to FastAPI{' '}
                <code>POST /api/v1/chat</code> (grounded Gemini tool-calling).
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Placeholder active so the pruned FT-05 build succeeds cleanly.
            </CardContent>
          </Card>
        </AnimatedSection>
      </main>
    </div>
  );
}
