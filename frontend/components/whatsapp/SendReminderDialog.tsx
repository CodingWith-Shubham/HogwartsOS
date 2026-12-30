'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { parseCost } from '@/components/pipeline/stageDialogShared';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { isClientRecord } from '@/lib/clients';
import { formatDate, formatINR } from '@/lib/formatter';
import { clientAccount, isPaymentAwaitingProof, isPaymentToVerify } from '@/lib/payments';
import { isAccepted } from '@/lib/repeat-sales';
import { cn } from '@/lib/utils';
import { errorText, reminderBlanks, showPhone, waLink, whatsapp, type Reminder, type ReminderFields, type ReminderList, type ReminderType } from '@/lib/whatsapp';

interface Person {
  leadId: string;
  name: string;
  phone: string;
  due: number;
  /** Money the client says they paid, waiting for someone to check. */
  toVerify: number;
  shoot: { date: string; time: string } | null;
  draft: string;
}

const KINDS: Record<ReminderType, string> = { shoot: 'Shoot', payment: 'Payment', draft: 'Draft' };

const sum = (payments: any[]) => payments.reduce((total, p) => total + (Number(p.amount) || 0), 0);

const get = async (path: string) => {
  const res = await authFetch(path, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || 'The server did not respond');
  return data;
};

const isLost = (lead: any) => /lost|not interested|closed|revoked/i.test(lead.status ?? '');

const byLead = (rows: any[], key = 'leadId') => {
  const groups = new Map<string, any[]>();
  rows.forEach((row) => groups.set(row[key], [...(groups.get(row[key]) ?? []), row]));
  return groups;
};

/** Everyone who can be reminded, with what the CRM knows about them. Balances follow the Clients page. */
const loadPeople = async (): Promise<(Person & { assignedTo: string })[]> => {
  const [clients, money, shootData, editing, repeat] = await Promise.all(
    ['/api/clients', '/api/payments', '/api/shoots', '/api/editing', '/api/upsell-crosssell'].map(get)
  );
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const payments = byLead(money.payments ?? []);
  const extras = byLead(money.openExtras ?? []);
  const sales = byLead(repeat.data?.entries ?? [], 'clientLeadId');
  const shoots = byLead(
    (shootData.shoots ?? []).filter((s: any) => s.bookingStatus === 'confirmed' && !s.isEditingOnly && String(s.shootDate ?? '').slice(0, 10) >= today)
  );
  const tasks: any[] = editing.tasks ?? [];
  const split = new Set(tasks.map((t) => t.editId));
  const drafts = byLead(
    [...tasks, ...(editing.editingProjects ?? []).filter((p: any) => !split.has(p.editId))].filter((t) => t.status === 'Draft Sent')
  );

  return (clients.leads ?? []).map((lead: any) => {
    const paid = payments.get(lead.leadId) ?? [];
    const accepted = isClientRecord(lead) || lead.proposalAccepted;
    const account = clientAccount(
      paid,
      [
        { id: '', cost: parseCost(lead.cost), status: lead.status, declined: !accepted },
        ...(sales.get(lead.leadId) ?? []).filter(isAccepted).map((e) => ({ id: String(e._id), cost: Number(e.cost) || 0 })),
      ],
      extras.get(lead.leadId) ?? []
    );
    const next = (shoots.get(lead.leadId) ?? []).sort((a, b) =>
      `${a.shootDate}${a.shootStartTime}`.localeCompare(`${b.shootDate}${b.shootStartTime}`)
    )[0];
    const draft = drafts.get(lead.leadId)?.[0];
    return {
      leadId: lead.leadId,
      name: lead.name || 'Unnamed client',
      phone: String(lead.phoneNumber ?? '').trim(),
      assignedTo: String(lead.assignedTo ?? ''),
      // A payment link can go out before the proposal is marked as accepted.
      due: account.outstanding || (accepted || isLost(lead) ? 0 : sum(paid.filter(isPaymentAwaitingProof))),
      toVerify: sum(paid.filter(isPaymentToVerify)),
      shoot: next ? { date: String(next.shootDate).slice(0, 10), time: next.shootStartTime ?? '' } : null,
      draft: draft ? draft.taskLabel || draft.taskType || draft.serviceType || 'video' : '',
    };
  });
};

const known = (person: Person, type: ReminderType) =>
  ({
    shoot: person.shoot ? formatDate(person.shoot.date) : '',
    payment: person.due > 0 ? `${formatINR(person.due)} due` : '',
    draft: person.draft ? 'Draft sent' : '',
  })[type];

/** People with something to be reminded of come first: nearest shoot, biggest amount due. */
const rank = (people: Person[], type: ReminderType) =>
  [...people].sort(
    (a, b) =>
      Number(Boolean(known(b, type))) - Number(Boolean(known(a, type))) ||
      (type === 'payment' ? b.due - a.due : 0) ||
      (type === 'shoot' ? (a.shoot?.date ?? '').localeCompare(b.shoot?.date ?? '') : 0) ||
      a.name.localeCompare(b.name)
  );

const detailsOf = (person: Person): ReminderFields => ({
  name: person.name,
  date: person.shoot?.date ?? '',
  time: person.shoot?.time ?? '',
  amount: person.due > 0 ? person.due : '',
  work: person.draft,
});

/** 98765 43210 → 919876543210. Twin of normalizePhone in the backend: a plus means the country code is there. */
const fullPhone = (value: string) => {
  const digits = value.replace(/\D/g, '').replace(/^0+/, '');
  const hasCode = /^\s*\+/.test(value) && !/^9\d{9}$/.test(digits);
  return digits.length === 10 && !hasCode ? `91${digits}` : digits;
};

const EMPTY: ReminderFields = { name: '', date: '', time: '', amount: '', work: '' };

/** Sends one reminder with details that can be changed first. `reminder` is a listed one, or null to choose a client. */
export function SendReminderDialog({ list, reminder, onClose, onSent }: {
  list: ReminderList;
  reminder: Reminder | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const { user } = useAuth();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [problem, setProblem] = useState('');
  const [type, setType] = useState<ReminderType>(reminder?.type ?? 'payment');
  const [person, setPerson] = useState<Person | null>(null);
  const [fields, setFields] = useState<ReminderFields>(reminder?.fields ?? EMPTY);
  const [picking, setPicking] = useState(false);
  const [term, setTerm] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (reminder) return;
    let current = true;
    loadPeople()
      .then((rows) => {
        if (!current) return;
        const me = [user?.name, user?.email, user?.username].map((v) => v?.trim().toLowerCase()).filter(Boolean);
        // Sales remind their own clients and the ones nobody owns, as in the inbox.
        setPeople(rows.filter((r) => user?.role !== 'sales' || !r.assignedTo || me.includes(r.assignedTo.trim().toLowerCase())));
      })
      .catch((error) => current && setProblem(errorText(error) ?? 'The server did not respond'));
    return () => {
      current = false;
    };
  }, [reminder, user]);

  const matches = useMemo(() => {
    const text = term.trim().toLowerCase();
    const digits = text.replace(/\D/g, '');
    return rank(
      (people ?? []).filter((p) => p.name.toLowerCase().includes(text) || (digits.length > 2 && p.phone.replace(/\D/g, '').includes(digits))),
      type
    ).slice(0, 100);
  }, [people, term, type]);

  const blanks = reminderBlanks(type, fields);
  const text = list.wording[type].replace(/\{\{(\d)\}\}/g, (_, n) => blanks[n - 1] || '…');
  const phone = reminder ? reminder.phone : person?.phone ?? '';
  const complete = blanks.every(Boolean) && Boolean(phone) && Boolean(reminder || person);
  const waPhone = reminder ? phone : fullPhone(phone);

  const set = (key: keyof ReminderFields) => (e: React.ChangeEvent<HTMLInputElement>) => setFields((f) => ({ ...f, [key]: e.target.value }));

  const send = async () => {
    setSending(true);
    try {
      if (reminder) await whatsapp('reminders', 'POST', { key: reminder.key, fields });
      else await whatsapp('reminders/client', 'POST', { leadId: person?.leadId, type, fields });
      toast.success(`Reminder sent to ${reminder?.name || person?.name}`);
      onSent();
    } catch (error) {
      toast.error('The reminder was not sent', { description: errorText(error) });
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !sending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{reminder ? `Edit reminder for ${reminder.name || 'this client'}` : 'Send a reminder'}</DialogTitle>
          <DialogDescription>Changes here only affect this message, not the booking or the payment.</DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (complete && list.ready[type] && !sending) void send();
          }}
        >
          {!reminder && (
            <>
              <Tabs value={type} onValueChange={(v) => setType(v as ReminderType)}>
                <TabsList aria-label="Kind of reminder">
                  {(Object.keys(KINDS) as ReminderType[]).map((k) => <TabsTrigger key={k} value={k}>{KINDS[k]}</TabsTrigger>)}
                </TabsList>
              </Tabs>
              <div className="space-y-1.5">
                <Label htmlFor="reminder-client">Client</Label>
                {/* modal, so the list can scroll inside the dialog */}
                <Popover modal open={picking} onOpenChange={(next) => { setPicking(next); if (next) setTerm(''); }}>
                  <PopoverTrigger asChild>
                    <Button id="reminder-client" type="button" variant="outline" disabled={!people} className="w-full justify-between font-normal">
                      <span className="truncate">{person?.name ?? (people ? 'Choose a client' : problem ? 'Clients could not load' : 'Loading clients')}</span>
                      <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
                    <Command shouldFilter={false}>
                      <CommandInput value={term} onValueChange={setTerm} placeholder="Search name or phone" />
                      <CommandList>
                        {matches.length === 0 && <CommandEmpty>No client found.</CommandEmpty>}
                        {matches.map((p) => (
                          <CommandItem
                            key={p.leadId}
                            value={p.leadId}
                            className="gap-2.5 px-3 py-2"
                            onSelect={() => {
                              // While the list fades out, a click must not change who gets the message.
                              if (!picking) return;
                              setPerson(p);
                              setFields(detailsOf(p));
                              setPicking(false);
                            }}
                          >
                            <span className="min-w-0 flex-1 truncate">{p.name}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">{known(p, type)}</span>
                            <Check className={cn('h-4 w-4 shrink-0', p.leadId === person?.leadId ? 'opacity-100' : 'opacity-0')} />
                          </CommandItem>
                        ))}
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                {problem && <p className="text-[13px] text-danger">{problem}</p>}
                {person && !phone && <p className="text-[13px] text-danger">This client has no phone number. Add it in Clients first.</p>}
                {person && !known(person, type) && (
                  <p className="text-[13px] text-muted-foreground">
                    {{ shoot: 'No confirmed shoot is coming up.', payment: 'Nothing is due on record.', draft: 'No draft is waiting for feedback.' }[type]} Fill in the details yourself.
                  </p>
                )}
                {person && type === 'payment' && person.toVerify > 0 && (
                  <p className="text-[13px] text-warning">They sent proof for {formatINR(person.toVerify)}, which still has to be verified.</p>
                )}
              </div>
            </>
          )}

          {(reminder || person) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="reminder-name">Name</Label>
                <Input id="reminder-name" value={fields.name} onChange={set('name')} maxLength={100} />
              </div>
              {type === 'shoot' && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="reminder-date">Shoot date</Label>
                    <Input id="reminder-date" type="date" value={fields.date} onChange={set('date')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reminder-time">Time</Label>
                    <Input id="reminder-time" value={fields.time} onChange={set('time')} maxLength={100} placeholder="10:00" />
                  </div>
                </>
              )}
              {type === 'payment' && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="reminder-amount">Amount (₹)</Label>
                  <Input id="reminder-amount" type="number" min="1" step="any" value={fields.amount} onChange={set('amount')} />
                </div>
              )}
              {type === 'draft' && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="reminder-work">What was edited</Label>
                  <Input id="reminder-work" value={fields.work} onChange={set('work')} maxLength={100} placeholder="Reel 1" />
                </div>
              )}
            </div>
          )}

          {(reminder || person) && (
            <div className="rounded-md bg-muted px-4 py-3">
              <p className="mb-1 text-[13px] text-muted-foreground">Message{waPhone && ` to ${showPhone(waPhone)}`}</p>
              <p className="break-words">{text}</p>
            </div>
          )}
          {!list.ready[type] && (
            <p className="text-[13px] text-muted-foreground">Sending from the CRM is not set up for this reminder. A manager can add it in Setup.</p>
          )}

          <DialogFooter className="gap-2 sm:space-x-0">
            {complete && (
              <Button type="button" variant="outline" asChild>
                <a href={waLink(waPhone, text)} target="_blank" rel="noreferrer">
                  Open in WhatsApp <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                </a>
              </Button>
            )}
            <Button type="submit" disabled={!complete || !list.ready[type] || sending}>{sending ? 'Sending' : 'Send'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
