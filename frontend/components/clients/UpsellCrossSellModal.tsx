'use client';

import { useEffect, useState } from 'react';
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
import { formatDate } from '@/lib/formatter';
import { SALE_TYPES, type SaleType } from '@/lib/stages';
import type { UpsellCrossSellEntry } from '@/components/clients/UpsellCrossSellPipeline';
import { serviceLabel } from '@/components/pipeline/stageDialogShared';
import { authFetch } from '@/lib/auth-fetch';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { Lead } from '@/lib/sheets/types';

interface EarlierWork {
  /** `<linkedType>:<linkedId>`, as the backend stores it. */
  value: string;
  label: string;
}

/** Everything already made for a client: the first project, each shoot, and each repeat sale. */
function earlierWorkOf(client: Lead, shoots: any[], sales: UpsellCrossSellEntry[]): EarlierWork[] {
  const mine = sales.filter((s) => s.clientLeadId === client.leadId);
  const saleName = (s: UpsellCrossSellEntry) => s.episodeName || serviceLabel(s.services.join(', ')) || SALE_TYPES[s.type].label;
  return [
    { value: `original:${client.leadId}`, label: `First project${client.servicePitched ? `, ${client.servicePitched}` : ''}` },
    ...shoots
      .filter((s) => s.leadId === client.leadId && s.shootDate && !['cancelled', 'conflict'].includes(s.bookingStatus ?? ''))
      .sort((a, b) => String(b.shootDate).localeCompare(String(a.shootDate)))
      .map((s) => {
        const sale = mine.find((m) => m._id === s.upsellCrossSellId);
        const name = sale ? saleName(sale) : s.serviceName || client.servicePitched || 'Shoot';
        return { value: `shoot:${s.shootId}`, label: `${name}, shot ${formatDate(s.shootDate)}` };
      }),
    ...mine.map((s) => ({
      value: `sale:${s._id}`,
      label: `${saleName(s)}${s.createdAt ? `, sold ${formatDate(s.createdAt)}` : ''}`,
    })),
  ];
}

interface UpsellCrossSellModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fixed client. Leave null to let the user pick from `clients`. */
  client: Lead | null;
  clients?: Lead[];
  salesMembers: string[];
  /** The type to start on, usually the tab it was opened from. */
  initialType?: SaleType;
  /** Receives the new sale, so the caller can open it. */
  onSuccess: (entry: UpsellCrossSellEntry) => void;
}

export function UpsellCrossSellModal({ open, onOpenChange, client: fixedClient, clients = [], salesMembers, initialType = 'newsale', onSuccess }: UpsellCrossSellModalProps) {
  const [type, setType] = useState<SaleType>(initialType);
  // Only a new sale stands on its own. The other two are always sold on top of earlier work.
  const addsToWork = type !== 'newsale';
  const [clientId, setClientId] = useState('');
  const client = fixedClient ?? clients.find((c) => c.leadId === clientId) ?? null;
  const [assignedTo, setAssignedTo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [work, setWork] = useState<EarlierWork[] | null>(null);
  const [linkedTo, setLinkedTo] = useState('');

  useEffect(() => {
    if (open) setType(initialType);
  }, [open, initialType]);

  const selectedClientId = client?.leadId;
  useEffect(() => {
    if (!open || !client) return;
    let current = true;
    setWork(null);
    setLinkedTo('');
    const list = (url: string, pick: (data: any) => any[]) =>
      authFetch(url, { cache: 'no-store' })
        .then(async (res) => (res.ok ? pick(await res.json()) : []))
        .catch(() => []);
    Promise.all([
      list(`/api/shoots?leadId=${encodeURIComponent(client.leadId)}`, (d) => d.shoots ?? []),
      list(`/api/upsell-crosssell?clientLeadId=${encodeURIComponent(client.leadId)}`, (d) => d.data?.entries ?? []),
    ]).then(([shoots, sales]) => current && setWork(earlierWorkOf(client, shoots, sales)));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when another client is picked
  }, [open, selectedClientId]);

  const resetForm = () => {
    setAssignedTo('');
    setClientId('');
    setLinkedTo('');
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) resetForm();
    onOpenChange(next);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!client) return;
    if (addsToWork && !linkedTo) {
      toast.error('Choose the project or episode this belongs to');
      return;
    }
    setSubmitting(true);

    const linked = addsToWork ? work?.find((w) => w.value === linkedTo) : undefined;
    const separator = linkedTo.indexOf(':');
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
          cost: Number(cost || 0),
          assignedTo,
          notes,
          ...(linked
            ? {
                linkedType: linkedTo.slice(0, separator),
                linkedId: linkedTo.slice(separator + 1),
                linkedLabel: linked.label,
              }
            : {}),
          reachout_done: 'yes',
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'The sale could not be created');
      }

      toast.success(`${SALE_TYPES[type].label} created for ${client.name}`);
      handleOpenChange(false);
      onSuccess(payload.data?.entry);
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
          <DialogTitle>{fixedClient ? `Add a sale for ${fixedClient.name}` : 'Add a sale'}</DialogTitle>
          <DialogDescription>
            You choose the services when you send the proposal. The client&apos;s earlier projects stay as they are.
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
                    {type === t && (
                      <span className="mt-1 block text-[13px] text-muted-foreground">For example: {SALE_TYPES[t].example}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {client && addsToWork && (
            <div className="space-y-2">
              <Label htmlFor="linkedTo">
                Which project or episode is it added to?
              </Label>
              <Select value={linkedTo} onValueChange={setLinkedTo} disabled={!work}>
                <SelectTrigger id="linkedTo">
                  <SelectValue placeholder={work ? 'Choose a project or episode' : 'Loading their projects'} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {(work ?? []).map((w) => (
                    <SelectItem key={w.value} value={w.value}>
                      {w.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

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
            <Button type="submit" disabled={submitting || !client || !assignedTo || (addsToWork && !linkedTo)}>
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

