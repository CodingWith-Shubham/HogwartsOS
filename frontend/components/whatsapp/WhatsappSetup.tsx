'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorText, whatsapp, type ReminderType, type Template, type WhatsappSettings } from '@/lib/whatsapp';

interface Status {
  settings: WhatsappSettings;
  connected: boolean;
  /** The BASIC plan: reminders only, sent through API campaigns. */
  campaigns: boolean;
  webhookReady: boolean;
  aiReady: boolean;
}

const REMINDERS: { type: ReminderType; title: string; when: string; blanks: string[] }[] = [
  { type: 'shoot', title: 'Shoot reminder', when: 'The day before a confirmed shoot', blanks: ['client name', 'date', 'start time'] },
  { type: 'payment', title: 'Payment reminder', when: 'Two days after a payment link, if no screenshot came in', blanks: ['client name', 'amount'] },
  { type: 'draft', title: 'Draft reminder', when: 'Two days after a draft was sent, if there is no answer', blanks: ['client name', 'what was edited'] },
];
const NONE = 'none';

export function WhatsappSetup() {
  const [status, setStatus] = useState<Status | null>(null);
  const [settings, setSettings] = useState<WhatsappSettings | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    whatsapp<Status>('settings')
      .then((data) => {
        setStatus(data);
        setSettings(data.settings);
      })
      .catch((error) => setProblem(errorText(error) ?? 'The server did not respond'));
    whatsapp<{ templates: Template[] }>('templates')
      .then((data) => setTemplates(data.templates))
      .catch((error) => toast.error('Templates could not load', { description: errorText(error) }));
  }, []);

  if (problem) return <Card className="p-5">Setup could not load: {problem}</Card>;
  if (!status || !settings) return <Card className="h-64 animate-pulse" />;

  const save = async () => {
    setSaving(true);
    try {
      setSettings((await whatsapp<{ settings: WhatsappSettings }>('settings', 'PUT', settings)).settings);
      toast.success('Settings saved');
    } catch (error) {
      toast.error('The settings were not saved', { description: errorText(error) });
    } finally {
      setSaving(false);
    }
  };
  const setReminder = (type: ReminderType, change: Partial<WhatsappSettings['reminders'][ReminderType]>) =>
    setSettings({ ...settings, reminders: { ...settings.reminders, [type]: { ...settings.reminders[type], ...change } } });

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader><CardTitle>Connection</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[1fr_auto] gap-y-2">
            {[
              ...(status.campaigns
                ? [['Send reminders through AiSensy (BASIC plan)', true]]
                : [['Send messages through AiSensy', status.connected]]),
              ['Receive messages from AiSensy', status.webhookReady],
              ['Claude for AI replies', status.aiReady],
            ].map(([label, ready]) => (
              <div key={String(label)} className="contents">
                <dt>{label}</dt>
                <dd className={ready ? 'text-success' : 'text-muted-foreground'}>{ready ? 'Set up' : 'Not set up'}</dd>
              </div>
            ))}
          </dl>
          {status.campaigns && (
            <p className="mt-3 max-w-prose text-[13px] text-muted-foreground">
              The inbox and AI replies need AiSensy’s PRO plan and a webhook, because the BASIC plan cannot pass on messages from clients.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>AI replies to new enquiries</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="aiEnabled">Let AI answer first</Label>
              <p className="max-w-prose text-[13px] text-muted-foreground">
                Only for numbers that never wrote before and have no proposal yet. It hands over when it knows what they need, for
                prices, payments and complaints, when it is unsure, and as soon as someone replies.
              </p>
            </div>
            <Switch id="aiEnabled" checked={settings.aiEnabled} onCheckedChange={(aiEnabled) => setSettings({ ...settings, aiEnabled })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="aiFacts">What the AI may tell people</Label>
            <Textarea
              id="aiFacts"
              rows={8}
              maxLength={20000}
              value={settings.aiFacts}
              onChange={(e) => setSettings({ ...settings, aiFacts: e.target.value })}
              placeholder="Services, address, opening hours, starting prices. Anything not written here goes to your team."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="aiMaxReplies">Most replies before a person takes over</Label>
            <Input
              id="aiMaxReplies"
              type="number"
              min={1}
              max={30}
              className="w-24"
              value={settings.aiMaxReplies}
              onChange={(e) => setSettings({ ...settings, aiMaxReplies: Number(e.target.value) })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Reminders</CardTitle></CardHeader>
        <CardContent className="divide-y">
          {status.campaigns && (
            <p className="max-w-prose pb-4 text-[13px] text-muted-foreground">
              For each reminder, create an API campaign in AiSensy with an approved template and set it live. Then type the campaign’s
              name here exactly as it is there.
            </p>
          )}
          {REMINDERS.map(({ type, title, when, blanks }) => {
            const value = settings.reminders[type];
            // Only templates with the right number of blanks can be filled in.
            const options = templates.filter((t) => t.params === blanks.length);
            return (
              <div key={type} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_16rem]">
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-[13px] text-muted-foreground">{when}. Blanks in order: {blanks.join(', ')}.</p>
                </div>
                <div className="space-y-2">
                  {status.campaigns ? (
                    <Input
                      aria-label={`${title} campaign name`}
                      placeholder="Campaign name"
                      value={value.template}
                      onChange={(e) => setReminder(type, { template: e.target.value, ...(e.target.value.trim() ? {} : { auto: false }) })}
                    />
                  ) : (
                    <Select
                      value={value.template || NONE}
                      onValueChange={(name) =>
                        setReminder(
                          type,
                          name === NONE
                            ? { template: '', auto: false }
                            : { template: name, language: templates.find((t) => t.name === name)?.language ?? value.language }
                        )
                      }
                    >
                      <SelectTrigger aria-label={`${title} template`}><SelectValue /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value={NONE}>No template</SelectItem>
                        {value.template && !options.some((t) => t.name === value.template) && <SelectItem value={value.template}>{value.template}</SelectItem>}
                        {options.map((t) => <SelectItem key={t.name} value={t.name}>{t.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  <div className="flex items-center gap-2">
                    <Switch id={`auto-${type}`} checked={value.auto} disabled={!value.template} onCheckedChange={(auto) => setReminder(type, { auto })} />
                    <Label htmlFor={`auto-${type}`}>Send automatically</Label>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Button onClick={() => void save()} disabled={saving}>{saving ? 'Saving' : 'Save settings'}</Button>
    </div>
  );
}
