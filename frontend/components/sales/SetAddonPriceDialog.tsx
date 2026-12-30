import { useEffect, useState } from 'react';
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
import type { Shoot } from '@/lib/sheets/types';

interface SetAddonPriceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shoot: Shoot | null;
  clientEmail: string;
  onSuccess: () => void;
}

export function SetAddonPriceDialog({
  open,
  onOpenChange,
  shoot,
  clientEmail,
  onSuccess,
}: SetAddonPriceDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [additionalCost, setAdditionalCost] = useState('');
  const [bankAccount, setBankAccount] = useState<'ICICI Bank' | 'Axis Bank'>('ICICI Bank');

  // Start from this shoot's own price, never one typed for another shoot.
  useEffect(() => {
    if (open) setAdditionalCost(Number(shoot?.additionalCost) > 0 ? String(shoot?.additionalCost) : '');
  }, [open, shoot]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!shoot) return;

    if (!additionalCost || isNaN(Number(additionalCost)) || Number(additionalCost) <= 0) {
      toast.error('Please enter a valid positive cost');
      return;
    }

    if (!bankAccount) {
      toast.error('Please select a bank account');
      return;
    }

    if (!clientEmail) {
      toast.error('This client has no email address', { description: 'Add one to the client, then send the price.' });
      return;
    }

    setSubmitting(true);
    try {
      // 1. Update shoot in database
      const save = (body: Record<string, unknown>) =>
        authFetch(`/api/shoots`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shootId: shoot.shootId, ...body }),
        });
      const response = await save({ additionalCost, addonPaymentStatus: 'price_set' });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error ?? 'Failed to update shoot addon cost');
      }

      // 2. Trigger webhook to email client
      await postWebhook('/send-addon-payment-link', {
        shoot_id: shoot.shootId,
        client_name: shoot.clientName,
        client_email: clientEmail,
        extra_camera: shoot.extraCamera || '0',
        extra_teleprompter: shoot.extraTeleprompter || '0',
        extra_duration_hours: shoot.extraDurationHours || '0',
        additional_cost: additionalCost,
        bank_account: bankAccount,
      }).catch(async (error) => {
        // The client never got it, so put the old price back and let sales try again.
        await save({ additionalCost: shoot.additionalCost || '0', addonPaymentStatus: shoot.addonPaymentStatus || 'pending' });
        throw error;
      });

      toast.success('Payment link sent to the client');
      setAdditionalCost('');
      setBankAccount('ICICI Bank');
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      toast.error('The payment link was not sent', {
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
          <DialogTitle>Price the extras</DialogTitle>
          <DialogDescription>
            {shoot?.clientName} gets an email with this amount and how to pay it.
          </DialogDescription>
        </DialogHeader>

        {shoot && (
          <div className="space-y-4 py-4 text-sm bg-muted/30 p-4 rounded-md border border-border mt-2">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Extra Camera:</span>
              <span className="font-medium">{shoot.extraCamera || '0'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Extra Teleprompter:</span>
              <span className="font-medium">{shoot.extraTeleprompter || '0'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Extra Duration:</span>
              <span className="font-medium">{shoot.extraDurationHours || '0'} hrs</span>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="additionalCost">Amount in ₹</Label>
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
            <Label htmlFor="bankAccount">Bank account</Label>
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
              Send payment link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
