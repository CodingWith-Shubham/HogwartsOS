'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SendReminderDialog } from '@/components/whatsapp/SendReminderDialog';
import { errorText, showPhone, waLink, whatsapp, type Reminder, type ReminderList, type ReminderType } from '@/lib/whatsapp';

const TITLES: Record<ReminderType, string> = {
  shoot: 'Shoots today and tomorrow',
  payment: 'Unpaid payment links',
  draft: 'Drafts waiting for feedback',
};

export function WhatsappReminders() {
  const [list, setList] = useState<ReminderList | null>(null);
  const [open, setOpen] = useState<Reminder | 'new' | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setList(await whatsapp<ReminderList>('reminders'));
      setProblem('');
    } catch (error) {
      setProblem(errorText(error) ?? 'The server did not respond');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (reminder: Reminder, manual: boolean) => {
    setBusy(reminder.key);
    try {
      await whatsapp('reminders', 'POST', { key: reminder.key, manual });
      toast.success(manual ? 'Marked as sent' : `Reminder sent to ${reminder.name}`);
    } catch (error) {
      toast.error(manual ? 'It was not marked' : 'The reminder was not sent', { description: errorText(error) });
    } finally {
      setBusy('');
      await load();
    }
  };

  if (problem && !list) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p>Reminders could not load: {problem}</p>
        <Button variant="outline" onClick={() => void load()}>Try again</Button>
      </Card>
    );
  }
  if (!list) return <Card className="h-48 animate-pulse" />;
  const { reminders } = list;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          Listed here: shoots today and tomorrow, and payment links and drafts with no answer for 2 to 30 days. You can remind any other client yourself.
        </p>
        <Button onClick={() => setOpen('new')}><Plus className="mr-1.5 h-4 w-4" />Send a reminder</Button>
      </div>
      {reminders.length === 0 && <Card className="p-8 text-center text-muted-foreground">Nothing is due right now</Card>}
      {(Object.keys(TITLES) as ReminderType[]).map((type) => {
        const rows = reminders.filter((r) => r.type === type);
        if (rows.length === 0) return null;
        return (
          <section key={type} aria-labelledby={`reminders-${type}`}>
            <h2 id={`reminders-${type}`} className="mb-2 font-semibold">
              {TITLES[type]} <span className="font-normal tabular-nums text-muted-foreground">{rows.length}</span>
            </h2>
            <Card className="divide-y">
              {rows.map((r) => (
                <div key={r.key} className="grid gap-3 px-5 py-4 lg:grid-cols-[1fr_auto] lg:items-center">
                  <div>
                    <p className="font-medium">
                      {r.name || 'Unnamed client'}
                      {r.phone && <span className="ml-2 font-normal text-muted-foreground">{showPhone(r.phone)}</span>}
                    </p>
                    <p className="max-w-prose text-[13px] text-muted-foreground">{r.text}</p>
                    {r.error && <p className="text-[13px] text-danger">{r.error}</p>}
                  </div>
                  {r.phone && (
                    <div className="flex flex-wrap gap-2">
                      {r.canSend && <Button size="sm" disabled={busy === r.key} onClick={() => void act(r, false)}>Send</Button>}
                      <Button size="sm" variant="outline" disabled={busy === r.key} onClick={() => setOpen(r)}>Edit</Button>
                      <Button size="sm" variant="outline" asChild>
                        <a href={waLink(r.phone, r.text)} target="_blank" rel="noreferrer">
                          Open in WhatsApp <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                        </a>
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === r.key} onClick={() => void act(r, true)}>Mark as sent</Button>
                    </div>
                  )}
                </div>
              ))}
            </Card>
          </section>
        );
      })}
      {open && (
        <SendReminderDialog
          list={list}
          reminder={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onSent={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
