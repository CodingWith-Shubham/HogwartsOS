'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { toast } from 'sonner';

export default function MarketingPage() {
  const { user, users } = useAuth();
  const [tasks, setTasks] = useState<any[]>([]);
  const [chosenTab, setChosenTab] = useState('');
  const [chosenMember, setChosenMember] = useState<Record<string, string>>({});
  const [assigningId, setAssigningId] = useState('');

  const userRole = user?.role;
  const userEmail = user?.email;
  const canAssign = ['super_admin', 'admin', 'manager'].includes(userRole ?? '');
  const members = users.filter((u) => u.role === 'marketing' && u.isActive !== false);

  const fetchTasks = useCallback(async () => {
    try {
      const endpoint = canAssign
        ? `/api/marketing`
        : `/api/marketing?assignedToEmail=${userEmail}`;
      const res = await authFetch(endpoint);
      const data = await res.json();
      if (res.ok) {
        setTasks(data.data.tasks);
      }
    } catch (err) {
      console.error(err);
    }
  }, [canAssign, userEmail]);

  useEffect(() => {
    fetchTasks();
    const interval = setInterval(fetchTasks, 30000);
    return () => clearInterval(interval);
  }, [fetchTasks]);

  const updateStatus = async (taskId: string, status: string) => {
    try {
      const res = await authFetch(`/api/marketing/${taskId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        toast.success(status === 'Completed' ? 'Task completed' : 'Task started');
        fetchTasks();
      } else {
        const error = await res.json();
        toast.error(error.error || 'Failed to update task');
      }
    } catch (err) {
      toast.error('Failed to update task');
    }
  };

  const assignTask = async (taskId: string) => {
    const member = members.find((m) => m.email === chosenMember[taskId]);
    if (!member) return;
    setAssigningId(taskId);
    try {
      const res = await authFetch(`/api/marketing/${taskId}/assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedToName: member.name, assignedToEmail: member.email }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      toast.success(`Assigned to ${member.name}`);
      await fetchTasks();
    } catch (err) {
      toast.error('Failed to assign the task', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setAssigningId('');
    }
  };

  const unassignedTasks = tasks.filter(t => t.status === 'Unassigned');
  const assignedTasks = tasks.filter(t => t.status === 'Assigned');
  const inProgressTasks = tasks.filter(t => t.status === 'In Progress');
  const completedTasks = tasks.filter(t => t.status === 'Completed');

  const lists = {
    ...(canAssign && { unassigned: { items: unassignedTasks, empty: 'Every task has someone on it.', action: '', next: '' } }),
    assigned: { items: assignedTasks, empty: 'No tasks waiting to start.', action: 'Start', next: 'In Progress' },
    in_progress: { items: inProgressTasks, empty: 'Nothing in progress.', action: 'Mark complete', next: 'Completed' },
    completed: { items: completedTasks, empty: 'Nothing completed yet.', action: '', next: '' },
  };

  return (
    <div>
      <PageHeader title="Marketing" description="Social media work sold to clients" />

      <Tabs value={chosenTab || (canAssign && unassignedTasks.length > 0 ? 'unassigned' : 'assigned')} onValueChange={setChosenTab}>
        <TabsList className="flex w-full">
          {[
            ...(canAssign ? [{ value: 'unassigned', label: 'To assign', count: unassignedTasks.length }] : []),
            { value: 'assigned', label: 'To start', count: assignedTasks.length },
            { value: 'in_progress', label: 'In progress', count: inProgressTasks.length },
            { value: 'completed', label: 'Completed', count: completedTasks.length },
          ].map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
              {t.count > 0 && <span className="ml-1.5 tabular-nums text-muted-foreground">{t.count}</span>}
            </TabsTrigger>
          ))}
        </TabsList>

        {Object.entries(lists).map(([value, list]) => (
          <TabsContent key={value} value={value} className="mt-5">
            <Card className="divide-y">
              {list.items.length === 0 ? (
                <p className="px-5 py-10 text-center text-muted-foreground">{list.empty}</p>
              ) : (
                list.items.map((task) => (
                  <div key={task.taskId} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium">{task.clientName}</p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {[
                          task.months && `${task.months} ${Number(task.months) === 1 ? 'month' : 'months'}`,
                          task.posts && `${task.posts} posts`,
                          task.socialMediaHandles,
                          task.assignedToName,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                      {task.marketingNotes && <p className="mt-2 max-w-prose">{task.marketingNotes}</p>}
                    </div>
                    {value === 'unassigned' && (
                      <div className="flex shrink-0 gap-2">
                        <Select
                          value={chosenMember[task.taskId] ?? ''}
                          onValueChange={(email) => setChosenMember((prev) => ({ ...prev, [task.taskId]: email }))}
                        >
                          <SelectTrigger className="h-9 w-[200px]" aria-label={`Team member for ${task.clientName}`}>
                            <SelectValue placeholder={members.length > 0 ? 'Choose a person' : 'No marketing team yet'} />
                          </SelectTrigger>
                          <SelectContent>
                            {members.map((m) => (
                              <SelectItem key={m.email} value={m.email}>{m.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          className="h-9"
                          disabled={!chosenMember[task.taskId] || assigningId === task.taskId}
                          onClick={() => assignTask(task.taskId)}
                        >
                          Assign
                        </Button>
                      </div>
                    )}
                    {list.action && (
                      <Button size="sm" variant="outline" className="shrink-0" onClick={() => updateStatus(task.taskId, list.next)}>
                        {list.action}
                      </Button>
                    )}
                  </div>
                ))
              )}
            </Card>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
