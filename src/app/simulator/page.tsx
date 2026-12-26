'use client';

import { AnimatedSection } from '@/components/animated-section';
import { WhatIfSimulator } from '@/components/analytics/what-if-simulator';

export default function SimulatorPage() {
  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <AnimatedSection>
          <WhatIfSimulator />
        </AnimatedSection>
      </main>
    </div>
  );
}
