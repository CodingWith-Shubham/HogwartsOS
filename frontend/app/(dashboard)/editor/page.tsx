'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, CheckCircle, ExternalLink, FileText, HardDrive,
  Scissors, Send, UserCheck, GitFork, MessageSquare, RotateCcw,
  CheckSquare, XSquare, Clock, Loader2, PlayCircle
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { TableShimmer } from '@/components/shared/ShimmerLoader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { postWebhook } from '@/lib/editing';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { ClientProfileModal } from '@/components/client-profile/ClientProfileModal';

type EditingTask = {
  task_id: string; edit_id: string; client_name: string; client_email?: string; service_type: string; task_type: string; task_label: string;
  data_link: string; assigned_to_name: string; assigned_to_email?: string; status: string; draft_link: string;
  managerComment: string; deadline_at: string; final_delivered: string;
  revision_count?: string;
  max_free_revisions?: string;
  correction_count?: string;
  editor_comment?: string;
  episode_label?: string;
  draft_sent_at?: string;
  pending_feedback_count?: number;
  revisions?: any[];
  shoot_date?: string;
  shoot_start_time?: string;
  shoot_end_time?: string;
};

type PendingRevision = {
  _id: string;
  feedback: string;
  revisionRound: number;
  clientName: string;
  feedbackGivenBy: string;
  feedbackDate: string;
  segregationType: string;
};

const statusClass: Record<string, string> = {
  Assigned: 'border-info/40 bg-info/15 text-info',
  'In Progress': 'border-warning/40 bg-warning/15 text-warning',
  'Draft Sent': 'border-info/40 bg-info/15 text-info',
  'Correction Requested': 'border-danger/40 bg-danger/15 text-danger',
  'In Revision': 'border-warning/40 bg-warning/15 text-warning',
  'Pending Segregation': 'border-info/50 bg-info/15 text-info',
  'Pending Extra Revision Approval': 'border-danger/40 bg-danger/15 text-danger',
  'Extra Revision Approved': 'border-success/40 bg-success/15 text-success',
  Delivered: 'border-success/40 bg-success/15 text-success',
};

function formatDeadline(value: string) {
  if (!value) return 'No deadline';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(date);
}

function parseFeedbackText(text: string) {
  if (!text) return { mainText: '', extras: '' };
  const markers = ['Video References:', 'Attachment Links:'];
  let minIndex = -1;
  for (const marker of markers) {
    const idx = text.indexOf(marker);
    if (idx !== -1 && (minIndex === -1 || idx < minIndex)) {
      minIndex = idx;
    }
  }
  
  if (minIndex !== -1) {
    return {
      mainText: text.substring(0, minIndex).trim(),
      extras: text.substring(minIndex).trim()
    };
  }
  
  return { mainText: text.trim(), extras: '' };
}

export default function EditorPage() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<EditingTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pickedTab, setPickedTab] = useState<string | null>(null);
  const [draftLinks, setDraftLinks] = useState<Record<string, string>>({});
  const [editorComments, setEditorComments] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [checkedFeedback, setCheckedFeedback] = useState<Record<string, Set<number>>>({});
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileClientInfo, setProfileClientInfo] = useState<any>(null);
  // segregation state: track which pending revisions are being acted on
  const [segregating, setSegregating] = useState<Record<string, 'correction' | 'revision' | null>>({});
  // split feedback state
  const [splitState, setSplitState] = useState<Record<string, { isOpen: boolean, items: string[], extras: string, saving?: boolean }>>({});

  const [assignedPage, setAssignedPage] = useState(1);
  const [inProgressPage, setInProgressPage] = useState(1);
  const [correctionsPage, setCorrectionsPage] = useState(1);
  const [draftsPage, setDraftsPage] = useState(1);
  const [withClientPage, setWithClientPage] = useState(1);
  const [revisionsPage, setRevisionsPage] = useState(1);
  const [segregatePage, setSegregatePage] = useState(1);
  const [deliveredPage, setDeliveredPage] = useState(1);

  const userEmail = user?.email;
  const userRole = user?.role;
  const userName = user?.name;

  const refresh = useCallback(async (silent = false) => {
    if (!userEmail) return;
    if (!silent) setRefreshing(true);
    try {
      const response = await authFetch('/api/editing', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Failed to load tasks');
      const mapped = (data.tasks || []).map((t: any) => ({
        task_id: t.taskId, edit_id: t.editId, client_name: t.clientName, client_email: t.emailId,
        service_type: t.serviceType, task_type: t.taskType, task_label: t.taskLabel,
        data_link: t.dataLink, assigned_to_name: t.assignedToName, assigned_to_email: t.assignedToEmail,
        status: t.status, draft_link: t.draftLink,
        managerComment: t.managerComment, deadline_at: t.deadlineAt, final_delivered: t.finalDelivered,
        revision_count: t.revisionCount?.toString() || '0',
        max_free_revisions: t.maxFreeRevisions?.toString() || '2',
        correction_count: t.correctionCount?.toString() || '0',
        editor_comment: t.editorComment || '',
        episode_label: t.episodeLabel || '',
        draft_sent_at: t.draftSentToClientAt || '',
        pending_feedback_count: t.pendingFeedbackCount || 0,
        shoot_date: t.shootDate,
        shoot_start_time: t.shootStartTime,
        shoot_end_time: t.shootEndTime,
        revisions: (data.revisions || [])
          .filter((r: any) => r.projectId === t.editId || r.projectId === t.taskId || r.taskId === t.taskId)
          .sort((a: any, b: any) => b.revisionRound - a.revisionRound)
      })).filter((t: any) => {
        if (userRole === 'manager' || userRole === 'admin' || userRole === 'super_admin') return true;
        const tEmail = t.assigned_to_email?.trim().toLowerCase();
        const uEmail = userEmail?.trim().toLowerCase();
        const tName = t.assigned_to_name?.trim().toLowerCase();
        const uName = userName?.trim().toLowerCase();
        const emailMatch = tEmail && uEmail && tEmail === uEmail;
        const nameMatch = tName && uName && tName === uName;
        return emailMatch || nameMatch;
      });
      setTasks(mapped);
    } catch (error) {
      if (!silent) toast.error('Failed to load tasks', { description: error instanceof Error ? error.message : 'Unknown error' });
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, [userEmail, userRole, userName]);

  useEffect(() => {
    refresh(true).finally(() => setLoading(false));
    const interval = setInterval(() => refresh(true), 30000);
    return () => clearInterval(interval);
  }, [refresh]);

  const groups = useMemo(() => ({
    assigned: tasks.filter((task) => task.status === 'Assigned' && parseInt(task.revision_count || '0') === 0),
    inProgress: tasks.filter((task) => task.status === 'In Progress' && parseInt(task.revision_count || '0') === 0),
    corrections: tasks.filter((task) => task.status === 'Correction Requested'),
    drafts: tasks.filter((task) => task.status === 'Draft Ready'),
    withClient: tasks.filter((task) => task.status === 'Draft Sent'),
    revisions: tasks.filter((task) =>
      task.status === 'In Revision' ||
      task.status === 'Extra Revision Approved' ||
      task.status === 'Pending Extra Revision Approval' ||
      (['Assigned', 'In Progress'].includes(task.status) && parseInt(task.revision_count || '0') > 0)
    ),
    segregate: tasks.filter((task) => {
      const validStatuses = ['Pending Segregation', 'Correction Requested', 'In Revision', 'Pending Extra Revision Approval', 'Extra Revision Approved'];
      return validStatuses.includes(task.status) && (task.status === 'Pending Segregation' || (task.pending_feedback_count ?? 0) > 0);
    }),
    delivered: tasks.filter((task) => ['Delivered', 'Client Satisfied', 'Completed'].includes(task.status)),
  }), [tasks]);

  const updateStatus = async (task: EditingTask, status: string, includeDraft = false) => {
    const draft_link = draftLinks[task.task_id]?.trim();
    if (includeDraft && !draft_link) { toast.error('Add a draft link first'); return; }

    if (status === 'Draft Sent' && task.managerComment) {
      const requiredChecks = task.managerComment.split('\n').filter(l => l.trim().length > 0).length;
      const checkedCount = checkedFeedback[task.task_id]?.size || 0;
      if (checkedCount < requiredChecks) {
        toast.error('Please check off all manager feedback points before submitting the new draft.');
        return;
      }
    }

    setSaving(task.task_id);
    try {
      const payload: Record<string, unknown> = {
        taskId: task.task_id,
        status,
        ...(includeDraft ? { 
          draftLink: draft_link,
          editorComment: editorComments[task.task_id]?.trim() || ''
        } : {})
      };

      const response = await authFetch('/api/editing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Failed to update task');

      if (status === 'Draft Ready' && draft_link) {
        await postWebhook('/draft-ready', {
          edit_id: task.edit_id,
          draft_link: draft_link,
          revision_count: task.revision_count || '0'
        });
      }

      toast.success(status === 'In Progress' ? 'Task started' : 'Draft submitted to manager');
      setDraftLinks((current) => ({ ...current, [task.task_id]: '' }));
      setEditorComments((current) => ({ ...current, [task.task_id]: '' }));
      await refresh(true);
    } catch (error) {
      toast.error('Could not update task', { description: error instanceof Error ? error.message : 'Unknown error' });
    } finally {
      setSaving(null);
    }
  };

  const handleSegregate = async (revisionId: string, type: 'correction' | 'revision', taskId: string) => {
    setSegregating(prev => ({ ...prev, [revisionId]: type }));
    try {
      const response = await authFetch('/api/editing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'segregate', revisionId, type, taskId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Failed to classify feedback');

      if (data.extraRevisionNeeded) {
        toast.warning('Revision limit reached! This has been flagged for manager approval.', { duration: 5000 });
      } else {
        toast.success(type === 'correction' ? 'Marked as Correction' : 'Marked as Revision', {
          description: data.stillPendingCount > 0 ? `${data.stillPendingCount} more feedback item(s) to classify` : 'All feedback classified!'
        });
      }
      await refresh(true);
    } catch (error) {
      toast.error('Could not classify feedback', { description: error instanceof Error ? error.message : 'Unknown error' });
    } finally {
      setSegregating(prev => ({ ...prev, [revisionId]: null }));
    }
  };

  const handleSplit = async (revisionId: string) => {
    const state = splitState[revisionId];
    if (!state) return;
    
    const validItems = state.items.map(l => l.trim()).filter(l => l.length > 0);
    if (validItems.length <= 1) {
      toast.error('Please enter at least two parts to split the feedback');
      return;
    }

    const itemsWithExtras = validItems.map(item => {
      return state.extras ? `${item}\n\n${state.extras}` : item;
    });

    setSplitState(prev => ({ ...prev, [revisionId]: { ...prev[revisionId], saving: true } }));
    try {
      const response = await authFetch(`/api/editing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'split', revisionId, items: itemsWithExtras })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Failed to split feedback');
      
      toast.success('Feedback split successfully');
      setSplitState(prev => {
        const next = { ...prev };
        delete next[revisionId];
        return next;
      });
      await refresh(true);
    } catch (error) {
      toast.error('Could not split feedback', { description: error instanceof Error ? error.message : 'Unknown error' });
    } finally {
      setSplitState(prev => prev[revisionId] ? { ...prev, [revisionId]: { ...prev[revisionId], saving: false } } : prev);
    }
  };

  // ─── Segregate Card ──────────────────────────────────────────────────────────
  const renderSegregateCard = (task: EditingTask, key?: string) => {
    const pendingRevisions = (task.revisions || []).filter(
      (r: PendingRevision) => r.segregationType === 'pending' || !r.segregationType
    );

    if (pendingRevisions.length === 0) return null;

    const revUsed = parseInt(task.revision_count || '0');
    const revMax = parseInt(task.max_free_revisions || '2');
    const revPct = Math.round((revUsed / revMax) * 100);

    return (
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-border/60">
            <div className="min-w-0">
              <h3 className="font-semibold text-sm truncate">{task.task_label || task.task_type}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">{task.client_name}, {task.service_type || 'Edit'}</p>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <Badge className="border-info/40 bg-info/10 text-info text-[11px] font-semibold gap-1">
                <Clock className="w-2.5 h-2.5" />
                Needs sorting
              </Badge>
              <span className="text-[11px] font-semibold text-info bg-info/10 border border-info/20 px-2 py-0.5 rounded-full">
                {pendingRevisions.length} item{pendingRevisions.length > 1 ? 's' : ''} pending
              </span>
            </div>
          </div>

          {/* Stats bar */}
          <div className="grid grid-cols-2 border-b border-border/60">
            <div className="flex items-center gap-2 px-4 py-2.5 border-r border-border/60">
              <CheckSquare className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <div>
                <p className="text-[11px] text-muted-foreground leading-none">Corrections</p>
                <p className="text-sm font-semibold text-foreground leading-tight">{task.correction_count || 0}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 px-4 py-2.5">
              <RotateCcw className="w-3.5 h-3.5 text-info shrink-0" />
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-muted-foreground leading-none">Revisions</p>
                  <p className="text-sm font-semibold text-foreground leading-tight">{revUsed}<span className="text-xs font-normal text-muted-foreground">/{revMax}</span></p>
                </div>
                <div className="mt-1 h-1 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className={cn('h-full rounded-full transition-all', revPct >= 100 ? 'bg-danger' : revPct >= 75 ? 'bg-warning' : 'bg-info')}
                    style={{ width: `${Math.min(revPct, 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Feedback items */}
          <div className="px-4 py-3 space-y-3">
            <p className="text-[11px] font-semibold text-info mb-2">
              Is each note a correction or a revision?
            </p>
            {pendingRevisions.map((rev: PendingRevision, idx: number) => {
              const isBusy = segregating[rev._id] != null;
              const isSplitOpen = splitState[rev._id]?.isOpen;
              
              return (
                <div
                  key={rev._id}
                  className="rounded-lg border border-border/70 bg-muted/30 overflow-hidden"
                >
                  {/* Round label */}
                  <div className="flex items-center justify-between px-3 py-1.5 bg-muted/50 border-b border-border/60">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      Round {rev.revisionRound} · {rev.feedbackGivenBy || 'Client'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => {
                          setSplitState(prev => {
                            const isCurrentlyOpen = prev[rev._id]?.isOpen;
                            if (isCurrentlyOpen) {
                              const next = { ...prev };
                              delete next[rev._id];
                              return next;
                            } else {
                              const { mainText, extras } = parseFeedbackText(rev.feedback || '');
                              return {
                                ...prev, 
                                [rev._id]: { isOpen: true, items: [mainText], extras }
                              };
                            }
                          });
                        }}
                        className="text-[11px] font-semibold text-info hover:text-info flex items-center gap-1"
                      >
                        <Scissors className="w-3 h-3" />
                        {isSplitOpen ? 'Cancel Split' : 'Split Feedback'}
                      </button>
                      {rev.feedbackDate && (
                        <span className="text-[11px] text-muted-foreground/70">
                          {new Date(rev.feedbackDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </span>
                      )}
                    </div>
                  </div>

                  {isSplitOpen ? (
                    <div className="p-3 bg-card border-b border-border/60">
                      <p className="text-xs text-muted-foreground mb-3">
                        Divide the feedback into multiple items below. Use the <strong>Add Split</strong> button to create more boxes.
                      </p>
                      
                      <div className="space-y-3">
                        {splitState[rev._id]?.items.map((item, idx) => (
                          <div key={idx} className="relative">
                            <div className="absolute -left-3 top-2 bottom-2 w-1 bg-info/20 rounded-r-md"></div>
                            <div className="flex gap-2">
                              <Textarea
                                value={item}
                                onChange={(e) => {
                                  setSplitState(prev => {
                                    const nextItems = [...(prev[rev._id]?.items || [])];
                                    nextItems[idx] = e.target.value;
                                    return { ...prev, [rev._id]: { ...prev[rev._id], items: nextItems } };
                                  });
                                }}
                                className="text-sm min-h-[80px] resize-none"
                                placeholder={`Feedback Part ${idx + 1}...`}
                              />
                              {splitState[rev._id]?.items.length > 1 && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="shrink-0 h-8 w-8 text-muted-foreground hover:text-danger hover:bg-danger/10"
                                  onClick={() => {
                                    setSplitState(prev => {
                                      const nextItems = [...(prev[rev._id]?.items || [])];
                                      nextItems.splice(idx, 1);
                                      return { ...prev, [rev._id]: { ...prev[rev._id], items: nextItems } };
                                    });
                                  }}
                                >
                                  <XSquare className="w-4 h-4" />
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="mt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full border-dashed text-xs h-8"
                          onClick={() => {
                            setSplitState(prev => {
                              const nextItems = [...(prev[rev._id]?.items || []), ''];
                              return { ...prev, [rev._id]: { ...prev[rev._id], items: nextItems } };
                            });
                          }}
                        >
                          + Add Split
                        </Button>
                      </div>

                      {splitState[rev._id]?.extras && (
                        <div className="mt-4 p-3 bg-muted/50 rounded-md border border-border/50">
                          <p className="text-[11px] font-semibold text-muted-foreground mb-2">Preserved Links</p>
                          <div className="text-xs text-muted-foreground whitespace-pre-wrap">
                            {splitState[rev._id].extras.split(/(https?:\/\/[^\s]+)/g).map((part: string, i: number) =>
                              part.match(/^https?:\/\//)
                                ? <a key={i} href={part} target="_blank" rel="noreferrer"
                                    className="text-info hover:text-info underline underline-offset-2 break-all">{part}</a>
                                : part
                            )}
                          </div>
                        </div>
                      )}

                      <div className="flex justify-end mt-4 gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setSplitState(prev => {
                              const next = { ...prev };
                              delete next[rev._id];
                              return next;
                            });
                          }}
                          className="h-8 text-xs"
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          disabled={splitState[rev._id]?.saving || (splitState[rev._id]?.items.filter(i => i.trim()).length || 0) <= 1}
                          onClick={() => handleSplit(rev._id)}
                          className="h-8"
                        >
                          {splitState[rev._id]?.saving ? <Loader2 className="w-3 h-3 animate-spin mr-1.5" /> : <Scissors className="w-3 h-3 mr-1.5" />}
                          Confirm Split
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Feedback text */}
                      <div className="px-3 py-2.5 border-l-2 border-info/40 ml-0 text-sm leading-relaxed whitespace-pre-wrap text-foreground/90">
                        {rev.feedback
                          ? rev.feedback.split(/(https?:\/\/[^\s]+)/g).map((part: string, i: number) =>
                              part.match(/^https?:\/\//)
                                ? <a key={i} href={part} target="_blank" rel="noreferrer"
                                    className="text-info hover:text-info underline underline-offset-2 break-all text-xs">{part}</a>
                                : part
                            )
                          : <span className="text-muted-foreground italic text-xs">No feedback text provided.</span>}
                      </div>

                      {/* Action buttons */}
                      <div className="grid grid-cols-2 border-t border-border/60">
                        <button
                          className={cn(
                            'flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold transition-all border-r border-border/60',
                            'text-foreground hover:bg-muted',
                            isBusy && 'opacity-50 cursor-not-allowed'
                          )}
                          disabled={isBusy}
                          onClick={() => handleSegregate(rev._id, 'correction', task.task_id)}
                        >
                          {segregating[rev._id] === 'correction'
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <CheckSquare className="w-3 h-3" />}
                          Correction
                        </button>
                        <button
                          className={cn(
                            'flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold transition-all',
                            'text-info hover:bg-info/15 hover:text-info',
                            isBusy && 'opacity-50 cursor-not-allowed'
                          )}
                          disabled={isBusy}
                          onClick={() => handleSegregate(rev._id, 'revision', task.task_id)}
                        >
                          {segregating[rev._id] === 'revision'
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <RotateCcw className="w-3 h-3" />}
                          Revision
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Hint */}
          <div className="px-4 pb-3">
            <p className="text-[11px] text-muted-foreground/60 leading-relaxed">
              <span className="text-muted-foreground font-semibold">Correction</span> fixes our mistake and is free.
              <span className="text-info font-semibold ml-1.5">Revision</span> is a new request and uses 1 of {revMax} free rounds.
            </p>
          </div>

          {/* Data link */}
          {task.data_link && (
            <div className="px-4 pb-4">
              <Button size="sm" variant="outline" asChild className="h-7 text-xs border-border/60">
                <a href={task.data_link} target="_blank" rel="noreferrer">
                  <HardDrive className="mr-1.5 h-3 w-3" />Footage
                </a>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  // ─── Regular Task Card ────────────────────────────────────────────────────────
  const TaskCard = ({ task }: { task: EditingTask }) => (
    <Card key={task.task_id}>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold">{task.task_label || task.task_type}</h3>
            <p className="text-sm text-muted-foreground">
              {[task.client_name, task.episode_label, task.service_type || 'Edit'].filter(Boolean).join(', ')}
            </p>
            {(task.shoot_date || task.shoot_start_time) && (
              <p className="text-sm text-muted-foreground mt-0.5 font-medium">
                {task.shoot_date ? new Date(task.shoot_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}
                {task.shoot_start_time ? `, ${task.shoot_start_time}${task.shoot_end_time ? ` - ${task.shoot_end_time}` : ''}` : ''}
              </p>
            )}
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge className={cn('shrink-0', statusClass[task.status] ?? '')}>{task.status}</Badge>
            {parseInt(task.revision_count || '0') > 0 && (
              <span className="text-[13px] text-muted-foreground">
                Revision {task.revision_count} of {task.max_free_revisions || '2'}
              </span>
            )}
            {parseInt(task.correction_count || '0') > 0 && (
              <span className="text-[13px] text-muted-foreground">
                {task.correction_count} {task.correction_count === '1' ? 'correction' : 'corrections'}
              </span>
            )}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">Due {formatDeadline(task.deadline_at)}</p>
        {task.status === 'Draft Sent' && task.draft_sent_at && (
          <p className="text-xs text-muted-foreground">With the client since {formatDeadline(task.draft_sent_at)}</p>
        )}
        {(user?.role === 'manager' || user?.role === 'admin' || user?.role === 'super_admin') && (
          <p className="text-[13px] text-muted-foreground">{task.assigned_to_name || 'No editor yet'}</p>
        )}


        {/* Extra revision approval notice */}
        {task.status === 'Pending Extra Revision Approval' && (
          <div className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2">
            <AlertCircle className="w-3.5 h-3.5 mt-0.5 text-danger shrink-0" />
            <p className="text-xs text-danger leading-relaxed">
              Free revision limit reached. Awaiting manager approval for extra revision.
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => { setProfileClientInfo({ name: task.client_name, email: task.client_email }); setProfileModalOpen(true); }}>
            <UserCheck className="mr-1.5 h-3.5 w-3.5" />Client profile
          </Button>
          <Button size="sm" variant="outline" asChild disabled={!task.data_link}>
            <a href={task.data_link} target="_blank" rel="noreferrer"><HardDrive className="mr-1.5 h-3.5 w-3.5" />Footage</a>
          </Button>
          {task.draft_link && (
            <Button size="sm" variant="outline" asChild>
              <a href={task.draft_link} target="_blank" rel="noreferrer"><ExternalLink className="mr-1.5 h-3.5 w-3.5" />View draft</a>
            </Button>
          )}
        </div>

        {task.managerComment && (
          <details className="rounded-md border border-border p-2 text-sm" open={task.status === 'In Revision' || task.status === 'Correction Requested'}>
            <summary className="cursor-pointer font-medium">Manager feedback</summary>
            <div className="mt-2 space-y-2">
              {task.managerComment.split('\n').filter(l => l.trim().length > 0).map((line, idx) => {
                const text = line.replace(/^•\s*/, '');
                const isChecked = checkedFeedback[task.task_id]?.has(idx) || false;
                return (
                  <div key={idx} className="flex items-start gap-2">
                    <Checkbox
                      id={`${task.task_id}-fb-${idx}`}
                      checked={isChecked}
                      onCheckedChange={(checked) => {
                        setCheckedFeedback(prev => {
                          const next = new Set(prev[task.task_id] || []);
                          if (checked) next.add(idx); else next.delete(idx);
                          return { ...prev, [task.task_id]: next };
                        });
                      }}
                    />
                    <label htmlFor={`${task.task_id}-fb-${idx}`} className="text-muted-foreground leading-snug cursor-pointer select-none">{text}</label>
                  </div>
                );
              })}
            </div>
          </details>
        )}

        {(() => {
          const activeRevs = (task.revisions || []).filter((r: any) => r.segregationType !== 'pending');
          if (activeRevs.length === 0) return null;
          const maxRound = Math.max(...activeRevs.map((r: any) => r.revisionRound || 1));
          const currentRevs = activeRevs.filter((r: any) => r.revisionRound === maxRound);
          
          return (
            <div className="space-y-3 mt-4">
              {currentRevs.map((rev: any, index: number) => (
                <details key={rev._id || index} className="rounded-lg border border-info/20 bg-info/5 overflow-hidden transition-all group"
                  open={['In Revision', 'In Progress', 'Extra Revision Approved', 'Correction Requested'].includes(task.status) && parseInt(task.revision_count || '0') > 0 && index === 0}>
                  <summary className="cursor-pointer px-4 py-2.5 bg-info/10 hover:bg-info/15 font-semibold text-sm flex items-center select-none border-b border-info/10 group-open:border-info/20">
                                        <span className="text-foreground/90">Client feedback, round {rev.revisionRound}</span>
                    {rev.segregationType && rev.segregationType !== 'pending' && (
                      <Badge className={cn('ml-auto text-[11px]  ', rev.segregationType === 'correction'
                        ? 'bg-danger/10 text-danger border-danger/20'
                        : 'bg-warning/10 text-warning border-warning/20')}>
                        {rev.segregationType}
                      </Badge>
                    )}
                  </summary>
                  <div className="px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-foreground/90 border-l-2 border-info/40 ml-4 my-2">
                    {rev.feedback
                      ? rev.feedback.split(/(https?:\/\/[^\s]+)/g).map((part: string, i: number) =>
                          part.match(/^https?:\/\//)
                            ? <a key={i} href={part} target="_blank" rel="noreferrer" className="text-info font-semibold hover:text-info hover:underline break-all underline-offset-2">{part}</a>
                            : part
                        )
                      : <span className="italic text-muted-foreground text-xs">No feedback text provided.</span>}
                  </div>
                </details>
              ))}
            </div>
          );
        })()}

        {task.status === 'Assigned' && (
          <Button size="sm" onClick={() => updateStatus(task, 'In Progress')} disabled={saving === task.task_id}>
            Mark In Progress
          </Button>
        )}

        {['In Progress', 'In Revision', 'Extra Revision Approved', 'Correction Requested'].includes(task.status) && (
          <div className="space-y-2 border-t border-border pt-3">
            <Input
              value={draftLinks[task.task_id] ?? ''}
              onChange={(event) => setDraftLinks((current) => ({ ...current, [task.task_id]: event.target.value }))}
              placeholder="https://drive.google.com/..."
            />
            {/* Optional editor comment for manager */}
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                Note for the manager <span className="text-muted-foreground/60">(optional)</span>
              </label>
              <Textarea
                value={editorComments[task.task_id] ?? ''}
                onChange={(e) => setEditorComments((current) => ({ ...current, [task.task_id]: e.target.value }))}
                placeholder="What you changed in this draft"
                rows={2}
                className="resize-none text-sm"
              />
            </div>
            <Button
              size="sm"
              onClick={() => updateStatus(task, 'Draft Ready', true)}
              disabled={saving === task.task_id || Boolean(
                task.managerComment &&
                (checkedFeedback[task.task_id]?.size || 0) < task.managerComment.split('\n').filter(l => l.trim().length > 0).length
              )}
            >
              {task.status === 'In Revision' || task.status === 'Correction Requested' ? 'Send revised draft' : 'Send draft'}
            </Button>
          </div>
        )}

        {task.status === 'Delivered' && (
          <p className="flex items-center gap-1.5 text-sm text-success">
            <CheckCircle className="h-4 w-4" />Completed
          </p>
        )}
      </CardContent>
    </Card>
  );

  if (loading) return (
    <div className="space-y-6">
      <PageHeader
        title="Editing"
        description={user?.role === 'manager' || user?.role === 'admin' || user?.role === 'super_admin' ? 'All editing tasks' : 'Individual task queue'}
      />
      <TableShimmer rows={6} cols={4} />
    </div>
  );

  const renderPagination = (page: number, setPage: (p: number) => void, totalItems: number, pageSize: number = 10) => {
    const totalPages = Math.ceil(totalItems / pageSize);
    if (totalPages <= 1) return null;
    return (
      <Pagination className="mt-4">
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious onClick={() => setPage(Math.max(1, page - 1))} className={page === 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'} />
          </PaginationItem>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
            <PaginationItem key={p}>
              <PaginationLink isActive={page === p} onClick={() => setPage(p)} className="cursor-pointer">
                {p}
              </PaginationLink>
            </PaginationItem>
          ))}
          <PaginationItem>
            <PaginationNext onClick={() => setPage(Math.min(totalPages, page + 1))} className={page === totalPages ? 'pointer-events-none opacity-50' : 'cursor-pointer'} />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    );
  };

  const panel = (items: EditingTask[], empty: string, page: number, setPage: (p: number) => void) => {
    if (items.length === 0) return (
      <Card className="md:col-span-2">
        <CardContent className="py-12 text-center text-sm text-muted-foreground">{empty}</CardContent>
      </Card>
    );
    const grouped = items.reduce((acc, task) => {
      const client = task.client_name || 'Unknown Client';
      if (!acc[client]) acc[client] = [];
      acc[client].push(task);
      return acc;
    }, {} as Record<string, EditingTask[]>);
    
    const clientKeys = Object.keys(grouped);
    const pageSize = 10;
    const paginatedKeys = clientKeys.slice((page - 1) * pageSize, page * pageSize);

    return (
      <div className="space-y-4">
        <Accordion type="multiple" className="w-full space-y-4" defaultValue={paginatedKeys}>
          {paginatedKeys.map((client) => {
            const clientTasks = grouped[client];
            return (
              <AccordionItem key={client} value={client} className="border-0">
                <AccordionTrigger className="px-0 py-3 hover:no-underline">
                  <div className="flex items-center gap-2 font-semibold">
                    {client}
                    <Badge variant="secondary" className="ml-2">{clientTasks.length}</Badge>
                  </div>
                </AccordionTrigger>
                <AccordionContent className="pb-2 pt-1">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {clientTasks.map((task) => TaskCard({ task }))}
                  </div>
                </AccordionContent>
              </AccordionItem>
            );
          })}
        </Accordion>
        {renderPagination(page, setPage, clientKeys.length, pageSize)}
      </div>
    );
  };

  // Segregate panel — shows SegregateCard components
  const segregatePanel = (items: EditingTask[], page: number, setPage: (p: number) => void) => {
    if (items.length === 0) return (
      <Card className="border-border/50">
        <CardContent className="py-14 text-center">
          <p className="text-muted-foreground">No client feedback to sort.</p>
        </CardContent>
      </Card>
    );
    const grouped = items.reduce((acc, task) => {
      const client = task.client_name || 'Unknown Client';
      if (!acc[client]) acc[client] = [];
      acc[client].push(task);
      return acc;
    }, {} as Record<string, EditingTask[]>);
    return (
      <div className="space-y-4">
        <p className="max-w-prose text-muted-foreground">
          Mark each note as a correction (our mistake, free) or a revision (a new request, uses one free round). The task
          then moves to the right step.
        </p>
        
        {(() => {
          const clientKeys = Object.keys(grouped);
          const pageSize = 10;
          const paginatedKeys = clientKeys.slice((page - 1) * pageSize, page * pageSize);

          return (
            <div className="space-y-4">
              <Accordion type="multiple" className="w-full space-y-3" defaultValue={paginatedKeys}>
                {paginatedKeys.map((client) => {
                  const clientTasks = grouped[client];
                  return (
                    <AccordionItem key={client} value={client} className="border-0">
                      <AccordionTrigger className="px-0 py-3 hover:no-underline">
                        <div className="flex items-center gap-2 font-semibold text-sm">
                          {client}
                          <Badge className="ml-2 bg-info/10 text-info border-info/20 text-[11px]">{clientTasks.length}</Badge>
                        </div>
                      </AccordionTrigger>
                      <AccordionContent className="pb-2 pt-1">
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          {clientTasks.map((task) => (
                            <div key={task.task_id}>
                              {renderSegregateCard(task)}
                            </div>
                          ))}
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  );
                })}
              </Accordion>
              {renderPagination(page, setPage, clientKeys.length, pageSize)}
            </div>
          );
        })()}
      </div>
    );
  };

  const isManagerView = user?.role === 'manager' || user?.role === 'admin' || user?.role === 'super_admin';

  // Until someone picks a tab, open the first step that has work.
  const activeTab =
    pickedTab ??
    ([
      ['corrections', groups.corrections],
      ['segregate', groups.segregate],
      ['revisions', groups.revisions],
      ['assigned', groups.assigned],
      ['in-progress', groups.inProgress],
      ['drafts', groups.drafts],
      ['with-client', groups.withClient],
    ] as const).find(([, items]) => items.length > 0)?.[0] ??
    'assigned';

  return (
    <div>
      <PageHeader
        title="Editing"
        description={isManagerView ? 'Every editor’s tasks, by step' : 'Your tasks, by step'}
        actions={
          <>
            {user?.role === 'super_admin' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => import('@/lib/export').then(({ exportToExcel }) => exportToExcel(tasks, 'editor_data'))}
              >
                Export
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => refresh()} disabled={refreshing}>
              Refresh
            </Button>
          </>
        }
      />

      <Tabs value={activeTab} onValueChange={setPickedTab}>
        <div className="tabs-scroll-container border-b">
          <TabsList className="flex w-max border-b-0">
            {[
              { value: 'assigned', label: 'To start', count: groups.assigned.length },
              { value: 'in-progress', label: 'In progress', count: groups.inProgress.length },
              { value: 'corrections', label: 'Corrections', count: groups.corrections.length },
              { value: 'drafts', label: 'With the manager', count: groups.drafts.length },
              { value: 'with-client', label: 'Pending with client', count: groups.withClient.length },
              { value: 'segregate', label: 'Sort feedback', count: groups.segregate.length },
              { value: 'revisions', label: 'Revisions', count: groups.revisions.length },
              { value: 'delivered', label: 'Delivered', count: groups.delivered.length },
            ].map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="shrink-0">
                {t.label}
                {t.count ? <span className="ml-1.5 tabular-nums text-muted-foreground">{t.count}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="assigned" className="mt-4">{panel(groups.assigned, 'Nothing waiting to start.', assignedPage, setAssignedPage)}</TabsContent>
        <TabsContent value="in-progress" className="mt-4">{panel(groups.inProgress, 'Nothing in progress.', inProgressPage, setInProgressPage)}</TabsContent>
        <TabsContent value="corrections" className="mt-4">{panel(groups.corrections, 'No corrections to do.', correctionsPage, setCorrectionsPage)}</TabsContent>
        <TabsContent value="drafts" className="mt-4">{panel(groups.drafts, 'No drafts waiting on review.', draftsPage, setDraftsPage)}</TabsContent>
        <TabsContent value="with-client" className="mt-4">{panel(groups.withClient, 'No drafts waiting on a client.', withClientPage, setWithClientPage)}</TabsContent>
        <TabsContent value="revisions" className="mt-4">{panel(groups.revisions, 'No revisions to do.', revisionsPage, setRevisionsPage)}</TabsContent>
        <TabsContent value="segregate" className="mt-4">{segregatePanel(groups.segregate, segregatePage, setSegregatePage)}</TabsContent>
        <TabsContent value="delivered" className="mt-4">{panel(groups.delivered, 'Nothing delivered yet.', deliveredPage, setDeliveredPage)}</TabsContent>
      </Tabs>

      <ClientProfileModal
        open={profileModalOpen}
        onOpenChange={setProfileModalOpen}
        clientInfo={profileClientInfo}
      />
    </div>
  );
}
