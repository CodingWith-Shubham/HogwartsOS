'use client';

import { AuthShell } from '@/components/layout/AuthShell';

interface MaintenanceScreenProps {
  reason: string;
}

export function MaintenanceScreen({ reason }: MaintenanceScreenProps) {
  return (
    <AuthShell title="Down for maintenance">
      <p className="text-muted-foreground">
        {reason || 'The CRM is being updated. Check back shortly.'}
      </p>
    </AuthShell>
  );
}
