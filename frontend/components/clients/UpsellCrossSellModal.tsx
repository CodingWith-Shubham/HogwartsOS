'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Loader2 } from 'lucide-react';
import { SALE_TYPES, type SaleType } from '@/lib/stages';
import { authFetch } from '@/lib/auth-fetch';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { Lead } from '@/lib/sheets/types';

/**
 * Services offered for upsell / cross-sell deals (multi-select).
 * Aligned with the studio's deliverables vocabulary used elsewhere in the app.
 */
export const UPSELL_SERVICE_OPTIONS = [
  'Podcast',
  'Reel',
  'Thumbnail',
  'Teaser',
  'Long Format Video',
  'Short Format Video',
  'Brand Film',
  'Product Video',
  'Event Coverage',
  'Podcast Editing',
  'Reel Editing',
  'Social Media Design',
];

/** Mirrors backend EDITING_ONLY_MARKERS — services with no shoot stage. */
const EDITING_ONLY_MARKERS = ['thumbnail', 'editing', 'edit', 'social media', 'design'];

export const detectEditingOnly = (services: string[]): boolean =>
  services.length > 0 &&
  services.every((s) => EDITING_ONLY_MARKERS.some((m) => s.trim().toLowerCase().includes(m)));

interface UpsellCrossSellModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fixed client. Leave null to let the user pick from `clients`. */
  client: Lead | null;
  clients?: Lead[];
  salesMembers: string[];
  onSuccess: () => void;
}

export function UpsellCrossSellModal({ open, onOpenChange, client: fixedClient, clients = [], salesMembers, onSuccess }: UpsellCrossSellModalProps) {
  const [type, setType] = useState<SaleType>('upsell');
  const [clientId, setClientId] = useState('');
  const client = fixedClient ?? clients.find((c) => c.leadId === clientId) ?? null;
  const [services, setServices] = useState<string[]>([]);
  const [assignedTo, setAssignedTo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const toggleService = (service: string) => {
    setServices((prev) => prev.includes(service) ? prev.filter((s) => s !== service) : [...prev, service]);
  };

  const resetForm = () => {
    setServices([]);
    setAssignedTo('');
    setClientId('');
    setType('upsell');
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) resetForm();
    onOpenChange(next);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!client) return;
    if (services.length === 0) {
      toast.error('Select at least one service');
      return;
    }
    setSubmitting(true);

    const formData = new FormData(e.currentTarget);
    const cost = formData.get('cost') as string;
    const notes = formData.get('notes') as string;

    try {
      const res = await authFetch('/api/upsell-crosssell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: client.leadId,
          clientLeadId: client.leadId,
          type,
          services,
          cost: Number(cost || 0),
          assignedTo,
          notes,
          reachout_done: 'yes',
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'The sale could not be created');
      }

      toast.success(`${SALE_TYPES[type].label} created for ${client.name}`);
      handleOpenChange(false);
      onSuccess();
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : 'The sale could not be created');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md overflow-y-auto max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>{fixedClient ? `New sale to ${fixedClient.name}` : 'New sale'}</DialogTitle>
          <DialogDescription>
            It follows the same steps as a new lead. The client&apos;s earlier projects stay as they are.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          {!fixedClient && (
            <div className="space-y-2">
              <Label htmlFor="saleClient">Client</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger id="saleClient">
                  <SelectValue placeholder="Choose a client" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {clients.map((c) => (
                    <SelectItem key={c.leadId} value={c.leadId}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <fieldset>
            <legend className="mb-2 text-sm font-medium">What kind of sale is it?</legend>
            <div className="divide-y rounded-md border">
              {(Object.keys(SALE_TYPES) as SaleType[]).map((t) => (
                <label key={t} className={cn('flex cursor-pointer gap-3 px-3 py-2.5', type === t && 'bg-accent')}>
                  <input
                    type="radio"
                    name="saleType"
                    value={t}
                    checked={type === t}
                    onChange={() => setType(t)}
                    className="mt-1 accent-foreground"
                  />
                  <span>
                    <span className="block font-medium">{SALE_TYPES[t].label}</span>
                    <span className="block text-[13px] text-muted-foreground">{SALE_TYPES[t].description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Multi-select services */}
          <div className="space-y-2">
            <Label>
              Services
            </Label>
            <div className="flex flex-wrap gap-2">
              {UPSELL_SERVICE_OPTIONS.map((service) => {
                const selected = services.includes(service);
                return (
                  <button
                    key={service}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleService(service)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-input text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {service}
                  </button>
                );
              })}
            </div>
                      </div>

          <div className="space-y-2">
            <Label htmlFor="assignTo">Sales rep</Label>
            <Select value={assignedTo} onValueChange={setAssignedTo} required>
              <SelectTrigger id="assignTo">
                <SelectValue placeholder="Choose a rep" />
              </SelectTrigger>
              <SelectContent>
                {salesMembers.map((member) => (
                  <SelectItem key={member} value={member}>
                    {member}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cost">Price in ₹</Label>
            <Input id="cost" name="cost" type="number" min="0" step="0.01" placeholder="0" required />
          </div>

          <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" name="notes" placeholder="Anything the team should know" className="min-h-[80px]" />
          </div>

          <DialogFooter className="pt-4">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !client || !assignedTo || services.length === 0}>
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating sale
                </>
              ) : (
                'Create sale'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

