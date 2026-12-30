'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WhatsappInbox } from '@/components/whatsapp/WhatsappInbox';
import { WhatsappReminders } from '@/components/whatsapp/WhatsappReminders';
import { WhatsappSetup } from '@/components/whatsapp/WhatsappSetup';
import { useAuth } from '@/lib/auth-context';
import { errorText, whatsapp, type Conversation } from '@/lib/whatsapp';

export default function WhatsappPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState('inbox');
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [connected, setConnected] = useState(true);
  const [campaigns, setCampaigns] = useState(false);
  const [failed, setFailed] = useState('');
  const canSetUp = ['manager', 'admin', 'super_admin'].includes(user?.role ?? '');

  const load = useCallback(async () => {
    try {
      const data = await whatsapp<{ connected: boolean; campaigns?: boolean; conversations: Conversation[] }>('conversations');
      setConversations(data.conversations);
      setConnected(data.connected);
      setCampaigns(Boolean(data.campaigns));
      setFailed('');
    } catch (error) {
      setFailed(errorText(error) ?? 'The server did not respond');
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), 10_000);
    return () => clearInterval(interval);
  }, [load]);

  const unread = (conversations ?? []).filter((c) => c.unread > 0 && c.mode === 'staff').length;

  return (
    <div>
      <PageHeader title="WhatsApp" description="Messages with clients and new enquiries" />
      {!connected && (
        <Card className="mb-5 p-4">
          <p className="font-medium">{campaigns ? 'Only reminders are connected' : 'WhatsApp is not connected yet'}</p>
          <p className="text-muted-foreground">
            {campaigns
              ? 'Read and answer client messages in AiSensy’s Live Chat. They do not appear here on the BASIC plan.'
              : 'Until the AiSensy details are added on the server, “Open in WhatsApp” still lets you write to clients yourself.'}
          </p>
        </Card>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="inbox">
            Inbox{unread > 0 && <span className="ml-1.5 tabular-nums text-muted-foreground">{unread}</span>}
          </TabsTrigger>
          <TabsTrigger value="reminders">Reminders</TabsTrigger>
          {canSetUp && <TabsTrigger value="setup">Setup</TabsTrigger>}
        </TabsList>
        <TabsContent value="inbox" className="mt-5">
          {failed && !conversations ? (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
              <p>Messages could not load: {failed}</p>
              <Button variant="outline" onClick={() => void load()}>Try again</Button>
            </Card>
          ) : conversations ? (
            <WhatsappInbox conversations={conversations} connected={connected} onChanged={load} />
          ) : (
            <Card className="h-96 animate-pulse" />
          )}
        </TabsContent>
        <TabsContent value="reminders" className="mt-5"><WhatsappReminders /></TabsContent>
        {canSetUp && <TabsContent value="setup" className="mt-5"><WhatsappSetup /></TabsContent>}
      </Tabs>
    </div>
  );
}
