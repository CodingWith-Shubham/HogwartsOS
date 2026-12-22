'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { toast } from 'sonner';

export default function MarketingPage() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState('assigned');

  const userRole = user?.role;
  const userEmail = user?.email;

  const fetchTasks = useCallback(async () => {
    try {
      const endpoint = userRole === 'super_admin' || userRole === 'admin' || userRole === 'manager'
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
  }, [userRole, userEmail]);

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

  const assignedTasks = tasks.filter(t => t.status === 'Assigned');
  const inProgressTasks = tasks.filter(t => t.status === 'In Progress');
  const completedTasks = tasks.filter(t => t.status === 'Completed');

  const lists = {
    assigned: { items: assignedTasks, empty: 'No tasks waiting to start.', action: 'Start', next: 'In Progress' },
    in_progress: { items: inProgressTasks, empty: 'Nothing in progress.', action: 'Mark complete', next: 'Completed' },
    completed: { items: completedTasks, empty: 'Nothing completed yet.', action: '', next: '' },
  };

  return (
    <div>
      <PageHeader title="Marketing" description="Social media work sold to clients" />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex w-full">
          {[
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
