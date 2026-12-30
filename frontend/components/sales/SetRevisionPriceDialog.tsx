import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { authFetch } from '@/lib/auth-fetch';
import { postWebhook } from '@/lib/editing';
import type { EditingProject } from '@/lib/sheets/types';

interface SetRevisionPriceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: EditingProject | null;
  onSuccess: () => void;
}

export function SetRevisionPriceDialog({
  open,
  onOpenChange,
  project,
  onSuccess,
}: SetRevisionPriceDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [additionalCost, setAdditionalCost] = useState('');
  const [bankAccount, setBankAccount] = useState<'ICICI Bank' | 'Axis Bank'>('ICICI Bank');

  // Prefill the cost if it was already set by the manager
  useEffect(() => {
    if (open && project?.extraRevisionCost) {
      setAdditionalCost(project.extraRevisionCost);
    } else if (!open) {
      setAdditionalCost('');
    }
  }, [open, project]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!project) return;

    if (!additionalCost || isNaN(Number(additionalCost)) || Number(additionalCost) <= 0) {
      toast.error('Please enter a valid positive cost');
      return;
    }

    if (!bankAccount) {
      toast.error('Please select a bank account');
      return;
    }

    setSubmitting(true);
    try {
      // 1. Update project in database
      const save = (body: Record<string, unknown>) =>
        authFetch('/api/editing', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId: project.editId, ...body }),
        });
      const response = await save({ extraRevisionCost: additionalCost, addonPaymentStatus: 'price_set' });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error ?? 'Failed to update revision cost');
      }

      // 2. Trigger webhook to email client
      await postWebhook('/send-revision-payment-link', {
        edit_id: project.editId,
        client_name: project.clientName,
        client_email: project.emailId || '',
        revision_count: project.revisionCount,
        additional_cost: additionalCost,
        bank_account: bankAccount,
      }).catch(async (error) => {
        // The client never got it, so put the old price back and let sales try again.
        await save({ extraRevisionCost: project.extraRevisionCost || '0', addonPaymentStatus: project.addonPaymentStatus || 'pending' });
        throw error;
      });

      toast.success('Revision price set and client notified!');
      setAdditionalCost('');
      setBankAccount('ICICI Bank');
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      toast.error('Failed to set revision price', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send Revision Payment Link</DialogTitle>
          <DialogDescription>
            Confirm the price for the extra revision for {project?.clientName} and send the payment link.
          </DialogDescription>
        </DialogHeader>

        {project && (
          <div className="space-y-4 py-4 text-sm bg-muted/30 p-4 rounded-md border border-border mt-2">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Revisions Requested:</span>
              <span className="font-medium">{project.revisionCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Free Revisions Allowed:</span>
              <span className="font-medium">{project.maxFreeRevisions || 2}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Service Type:</span>
              <span className="font-medium">{project.serviceType}</span>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="additionalCost">Additional Cost (₹)</Label>
            <Input
              id="additionalCost"
              type="number"
              placeholder="e.g. 1500"
              value={additionalCost}
              onChange={(e) => setAdditionalCost(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bankAccount">Bank Account *</Label>
            <Select value={bankAccount} onValueChange={(val: 'ICICI Bank' | 'Axis Bank') => setBankAccount(val)}>
              <SelectTrigger id="bankAccount">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ICICI Bank">ICICI Bank</SelectItem>
                <SelectItem value="Axis Bank">Axis Bank</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save & Send Link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
