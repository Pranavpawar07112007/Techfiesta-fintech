'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck } from 'lucide-react';

export function FinancialHealthReport() {
  // TODO (Ved - Prompt 18): Fetch GET /api/v1/ml/health-score and render 0-100 ring + 4 pillar bars.
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <ShieldCheck className="h-5 w-5 text-primary" />
          Financial Health Score (0–100)
          <Badge variant="outline">Pending Prompt 18</Badge>
        </CardTitle>
        <CardDescription>
          Legacy Firebase/Genkit health report removed during Stage 1 pruning.
          Will display the deterministic 4-pillar score from{' '}
          <code>GET /api/v1/ml/health-score</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        30% Savings Rate &bull; 30% Emergency Runway &bull; 25% Auto-EMI DTI
        &bull; 15% Fixed Expense Ratio
      </CardContent>
    </Card>
  );
}
