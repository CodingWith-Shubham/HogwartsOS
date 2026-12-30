'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, FileText, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { FilterChips } from '@/components/shared/FilterChips';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { authFetch } from '@/lib/auth-fetch';
import { cn } from '@/lib/utils';
import { errorText, showPhone, waLink, whatsapp, type Conversation, type Template, type WhatsappMessage } from '@/lib/whatsapp';

type Filter = 'waiting' | 'ai' | 'all';

const timeOf = (value: string) => {
  const date = new Date(value);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString('en-IN', today ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const STATUS: Partial<Record<WhatsappMessage['status'], string>> = {
  sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent', manual: 'Sent from a phone',
};

function Media({ message }: { message: WhatsappMessage }) {
  const src = message.mediaUrl || (message.mediaId ? `/api/whatsapp/media/${message._id}` : '');
  if (!src) return message.text ? null : <p className="italic">{message.type === 'text' ? 'Empty message' : `Sent a ${message.type}`}</p>;
  if (message.type === 'image' || message.type === 'sticker') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={message.text || 'Photo from the client'} loading="lazy" className="mb-1 max-h-72 rounded-md" />;
  }
  if (message.type === 'video') return <video src={src} controls preload="none" className="mb-1 max-h-72 rounded-md" />;
  if (message.type === 'audio') return <audio src={src} controls preload="none" className="mb-1 max-w-full" />;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 underline underline-offset-4">
      <FileText className="h-4 w-4" /> Open file
    </a>
  );
}

export function WhatsappInbox({
  conversations,
  connected,
  onChanged,
}: {
  conversations: Conversation[];
  connected: boolean;
  onChanged: () => Promise<void>;
}) {
  const [openId, setOpenId] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    setOpenId(new URLSearchParams(window.location.search).get('open') ?? '');
  }, []);

  const waiting = conversations.filter((c) => c.mode === 'staff' && c.unread > 0);
  const withAi = conversations.filter((c) => c.mode === 'ai');
  const term = search.trim().toLowerCase();
  const digits = term.replace(/\D/g, '');
  const shown = (filter === 'waiting' ? waiting : filter === 'ai' ? withAi : conversations).filter(
    (c) => !term || c.name.toLowerCase().includes(term) || (digits !== '' && c.phone.includes(digits))
  );
  const open = conversations.find((c) => c._id === openId);

  return (
    <div className="grid overflow-hidden rounded-lg border bg-card lg:h-[calc(100vh-15rem)] lg:min-h-[30rem] lg:grid-cols-[20rem_1fr]">
      <div className={cn('flex min-h-0 flex-col border-r', open && 'hidden lg:flex')}>
        <div className="space-y-2 border-b p-3">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or number" aria-label="Search conversations" />
          <FilterChips
            label="Conversations"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'waiting', label: 'Needs a reply', count: waiting.length },
              { value: 'ai', label: 'With AI', count: withAi.length },
            ]}
          />
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 && (
            <li className="p-8 text-center text-muted-foreground">{conversations.length === 0 ? 'No messages yet' : 'Nothing here'}</li>
          )}
          {shown.map((c) => (
            <li key={c._id}>
              <button
                type="button"
                aria-current={c._id === openId}
                onClick={() => setOpenId(c._id)}
                className={cn('w-full border-b px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', c._id === openId && 'bg-secondary')}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn('truncate', c.unread > 0 ? 'font-semibold' : 'font-medium')}>{c.name || showPhone(c.phone)}</span>
                  <span className="shrink-0 text-[12px] text-muted-foreground">{timeOf(c.lastMessageAt)}</span>
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] text-muted-foreground">{c.lastText}</span>
                  {c.mode === 'ai' ? (
                    <Badge variant="outline" className="shrink-0">AI</Badge>
                  ) : c.unread > 0 ? (
                    <Badge className="shrink-0" aria-label={`${c.unread} unread`}>{c.unread}</Badge>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {open ? (
        <Thread key={open._id} conversation={open} connected={connected} onBack={() => setOpenId('')} onChanged={onChanged} />
      ) : (
        <div className="hidden items-center justify-center p-8 text-muted-foreground lg:flex">Choose a conversation</div>
      )}
    </div>
  );
}

function Thread({
  conversation,
  connected,
  onBack,
  onChanged,
}: {
  conversation: Conversation;
  connected: boolean;
  onBack: () => void;
  onChanged: () => Promise<void>;
}) {
  const id = conversation._id;
  const [messages, setMessages] = useState<WhatsappMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setMessages((await whatsapp<{ messages: WhatsappMessage[] }>(`conversations/${id}/messages`)).messages);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);

  // The list refreshes every 10 seconds; a new last message there reloads the thread.
  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), 10_000);
    return () => clearInterval(interval);
  }, [load, conversation.lastMessageAt]);

  // Reading is by a person, so an answer the AI still owes keeps its own state.
  useEffect(() => {
    if (conversation.unread > 0 && conversation.mode === 'staff') {
      whatsapp(`conversations/${id}/read`, 'POST').then(onChanged).catch(() => undefined);
    }
  }, [id, conversation.unread, conversation.mode, onChanged]);

  const newest = messages?.[messages.length - 1]?._id;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [newest]);

  const act = async (work: () => Promise<unknown>, done: string, problem: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast.success(done);
      return true;
    } catch (error) {
      toast.error(problem, { description: errorText(error) });
      return false;
    } finally {
      setBusy(false);
      await Promise.all([load(), onChanged()]);
    }
  };

  const sendText = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || busy) return;
    if (await act(() => whatsapp(`conversations/${id}/messages`, 'POST', { text }), '', 'The message was not sent')) setText('');
  };

  const addLead = () =>
    act(
      async () => {
        const res = await authFetch('/api/clients', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: conversation.name || showPhone(conversation.phone),
            phoneNumber: conversation.phone.startsWith('91') && conversation.phone.length === 12 ? conversation.phone.slice(2) : conversation.phone,
            source: 'WhatsApp',
            reachoutDone: 'Yes',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error);
        await whatsapp(`conversations/${id}/link`, 'POST', { leadId: data.lead.leadId });
      },
      'Added to Leads',
      'The lead was not added'
    );

  return (
    <div className="flex min-h-[70vh] flex-col lg:min-h-0">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-[10rem] flex-1">
          <p className="truncate font-medium">{conversation.name || showPhone(conversation.phone)}</p>
          <p className="truncate text-[13px] text-muted-foreground">
            {[showPhone(conversation.phone), conversation.clientStatus, conversation.assignedTo].filter(Boolean).join(', ')}
          </p>
        </div>
        {conversation.leadId ? (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/sales?open=${encodeURIComponent(conversation.leadId)}`}>Open client</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void addLead()}>Add as lead</Button>
        )}
        <Button variant="outline" size="sm" asChild>
          <a href={waLink(conversation.phone)} target="_blank" rel="noreferrer">
            Open in WhatsApp <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
          </a>
        </Button>
      </div>

      {conversation.mode === 'ai' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-[13px]">
          <span>AI is answering this enquiry. Replying yourself stops it.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => whatsapp(`conversations/${id}/take-over`, 'POST'), 'You have the conversation', 'That did not work')}>
            Take over
          </Button>
        </div>
      ) : (
        conversation.handoverReason && <p className="border-b bg-muted/40 px-4 py-2 text-[13px]">Handed over: {conversation.handoverReason}</p>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {failed && <p className="text-center text-[13px] text-danger">Messages could not refresh. Trying again.</p>}
        {!messages && !failed && <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />}
        {messages?.map((m) => (
          <div key={m._id} className={cn('flex', m.direction === 'out' && 'justify-end')}>
            <div className="max-w-[85%] sm:max-w-[70%]">
              <div className={cn('rounded-lg px-3 py-2', m.direction === 'in' ? 'bg-muted' : 'bg-secondary', m.status === 'failed' && 'border border-danger/50')}>
                <Media message={m} />
                {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
              </div>
              <p className={cn('mt-1 text-[12px] text-muted-foreground', m.direction === 'out' && 'text-right')}>
                {[m.direction === 'out' ? m.senderName : '', timeOf(m.sentAt), STATUS[m.status]].filter(Boolean).join(', ')}
              </p>
              {m.status === 'failed' && (
                <p className="text-right text-[12px] text-danger">
                  {m.error}{' '}
                  <a className="underline underline-offset-4" href={waLink(conversation.phone, m.text)} target="_blank" rel="noreferrer">Send it in WhatsApp</a>
                </p>
              )}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      {/* Room on the right for the chat assistant button. */}
      <form onSubmit={sendText} className="border-t p-3 pr-20">
        {conversation.canSendText ? (
          <div className="flex items-end gap-2">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) void sendText(e);
              }}
              maxLength={4096}
              rows={2}
              disabled={!connected}
              placeholder="Write a reply"
              aria-label="Reply"
              className="min-h-[2.75rem] resize-none"
            />
            <Button type="submit" size="icon" disabled={!connected || busy || !text.trim()} aria-label="Send">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            It is over 24 hours since they wrote. WhatsApp only lets businesses send an approved template now.
          </p>
        )}
        <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={!connected || busy} onClick={() => setTemplateOpen(true)}>
          Send a template
        </Button>
      </form>

      <TemplateDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        name={conversation.name}
        busy={busy}
        onSend={async (template) => {
          if (await act(() => whatsapp(`conversations/${id}/messages`, 'POST', { template }), 'Template sent', 'The template was not sent')) setTemplateOpen(false);
        }}
      />
    </div>
  );
}

function TemplateDialog({
  open,
  onOpenChange,
  name,
  busy,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  busy: boolean;
  onSend: (template: { name: string; params: string[] }) => Promise<void>;
}) {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState('');
  const [params, setParams] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setChosen('');
    setProblem('');
    whatsapp<{ templates: Template[] }>('templates')
      .then((data) => setTemplates(data.templates))
      .catch((error) => setProblem(errorText(error) ?? 'Templates could not load'));
  }, [open]);

  const template = templates?.find((t) => t.name === chosen);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send a template</DialogTitle>
          <DialogDescription>Templates are written and approved in AiSensy.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (template) void onSend({ name: template.name, params });
          }}
        >
          {problem && <p className="text-danger">{problem}</p>}
          <Select
            value={chosen}
            disabled={!templates?.length}
            onValueChange={(value) => {
              setChosen(value);
              const count = templates?.find((t) => t.name === value)?.params ?? 0;
              setParams(Array.from({ length: count }, (_, i) => (i === 0 ? name : '')));
            }}
          >
            <SelectTrigger aria-label="Template">
              <SelectValue placeholder={!templates && !problem ? 'Loading templates' : templates?.length ? 'Choose a template' : 'No approved templates'} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {templates?.map((t) => <SelectItem key={t.name} value={t.name}>{t.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {template && (
            <>
              {params.map((value, i) => (
                <div key={i} className="space-y-1.5">
                  <Label htmlFor={`param-${i}`}>Blank {i + 1}</Label>
                  <Input id={`param-${i}`} required value={value} onChange={(e) => setParams((prev) => prev.map((p, n) => (n === i ? e.target.value : p)))} />
                </div>
              ))}
              <p className="whitespace-pre-wrap rounded-md bg-muted p-3">
                {template.text.replace(/\{\{(\d+)\}\}/g, (blank, n) => params[Number(n) - 1] || blank)}
              </p>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!template || busy}>{busy ? 'Sending' : 'Send'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
