'use client';

import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { authFetch } from '@/lib/auth-fetch';
import { formatINR } from '@/lib/formatter';
import { isoDay } from '@/lib/period';
import { serviceLabel } from '@/components/pipeline/stageDialogShared';
import { toast } from 'sonner';

interface BillableSale {
  leadId: string;
  saleId: string;
  clientName: string;
  service: string;
  episodeLabel: string;
  isRepeat: boolean;
  cost: number;
  unbilled: number;
}

const inDays = (count: number) => {
  const date = new Date();
  date.setDate(date.getDate() + count);
  return isoDay(date);
};

export function InvoiceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [sales, setSales] = useState<BillableSale[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [clientId, setClientId] = useState('');
  const [saleId, setSaleId] = useState('');
  const [covers, setCovers] = useState<'sale' | 'extras'>('sale');
  const [amount, setAmount] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setClientId('');
    setSaleId('');
    setCovers('sale');
    setAmount('');
    setDescription('');
    setIssueDate(inDays(0));
    setDueDate(inDays(7));
    setSales(null);
    setFailed(false);
    authFetch('/api/finance/billable', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setSales((await res.json()).sales ?? []);
      })
      .catch(() => setFailed(true));
  }, [open]);

  const clients = useMemo(
    () => Array.from(new Map((sales ?? []).map((s) => [s.leadId, s.clientName || 'Unnamed client']))),
    [sales]
  );
  const ofClient = (sales ?? []).filter((s) => s.leadId === clientId);
  const nameOf = (s: BillableSale) =>
    [s.isRepeat ? 'Repeat sale' : 'First project', serviceLabel(s.service), s.episodeLabel].filter(Boolean).join(', ');

  const chooseSale = (sale: BillableSale | undefined, kind = covers) => {
    setSaleId(sale ? sale.saleId || 'original' : '');
    if (!sale) return;
    setAmount(kind === 'sale' && sale.unbilled > 0 ? String(sale.unbilled) : '');
    setDescription([serviceLabel(sale.service), sale.episodeLabel].filter(Boolean).join(', '));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/finance/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId: clientId,
          saleId: saleId === 'original' ? '' : saleId,
          covers,
          amount: Number(amount),
          issueDate,
          dueDate,
          description,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Please try again');
      toast.success(`${data.invoice.number} created`);
      onOpenChange(false);
      onCreated();
    } catch (error) {
      toast.error('The invoice was not created', { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const selected = ofClient.find((s) => (s.saleId || 'original') === saleId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create invoice</DialogTitle>
          <DialogDescription>It counts as billed now, and as received once a payment is verified.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="invoiceClient">Client</Label>
            <Select
              value={clientId}
              disabled={!sales}
              onValueChange={(id) => {
                setClientId(id);
                const own = (sales ?? []).filter((s) => s.leadId === id);
                chooseSale(own.length === 1 ? own[0] : undefined);
              }}
            >
              <SelectTrigger id="invoiceClient">
                <SelectValue placeholder={failed ? 'Clients could not load' : sales ? 'Choose a client' : 'Loading clients'} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {clients.map(([id, name]) => (
                  <SelectItem key={id} value={id}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {clientId && (
            <div className="space-y-2">
              <Label htmlFor="invoiceSale">For</Label>
              <Select value={saleId} onValueChange={(id) => chooseSale(ofClient.find((s) => (s.saleId || 'original') === id))}>
                <SelectTrigger id="invoiceSale"><SelectValue placeholder="Choose a project or order" /></SelectTrigger>
                <SelectContent>
                  {ofClient.map((s) => (
                    <SelectItem key={s.saleId || 'original'} value={s.saleId || 'original'}>{nameOf(s)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected && (
                <p className="text-[13px] text-muted-foreground">
                  Price {formatINR(selected.cost)}, {selected.unbilled > 0 ? `${formatINR(selected.unbilled)} not billed yet` : 'all billed'}
                </p>
              )}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="invoiceCovers">Charge</Label>
            <Select
              value={covers}
              onValueChange={(v) => {
                setCovers(v as 'sale' | 'extras');
                chooseSale(selected, v as 'sale' | 'extras');
              }}
            >
              <SelectTrigger id="invoiceCovers"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sale">Part of the agreed price</SelectItem>
                <SelectItem value="extras">Extras on top of the price</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="invoiceAmount">Amount in ₹</Label>
            <Input id="invoiceAmount" type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="invoiceDate">Invoice date</Label>
              <Input id="invoiceDate" type="date" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invoiceDue">Due date</Label>
              <Input id="invoiceDue" type="date" required min={issueDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="invoiceText">Description</Label>
            <Textarea id="invoiceText" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || !clientId || !saleId}>{saving ? 'Creating' : 'Create invoice'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
