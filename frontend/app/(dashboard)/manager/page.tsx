'use client';

import { authFetch } from '@/lib/auth-fetch';

import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ManagerShimmer } from '@/components/shared/ShimmerLoader';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Briefcase, Camera, Scissors, CheckCircle, ExternalLink, Loader2, HardDrive, Mail,
} from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { formatINR, formatDate } from '@/lib/formatter';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';
import { useAuth } from '@/lib/auth-context';
import type { EditingProject, Lead, Shoot } from '@/lib/sheets/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { ShootAddons } from '@/components/shoot/ShootAddons';
import { addonNeedsAction, billableAddons } from '@/lib/shoot-addons';
import { ManagerTaskBoard } from '@/components/manager/ManagerTaskBoard';
import { findAssignedSalespersonEmail, findClientEmail, isExtraRevisionNeeded, postWebhook } from '@/lib/editing';
import type { UpsellCrossSellEntry } from '@/components/clients/UpsellCrossSellPipeline';

const EDITOR_WORKLOAD_URL = '/api/editing/workload';

// "Only space" (studio rental) bookings have no editing work: once the footage
// drive link is uploaded they skip the Assign Editor queue and land directly in
// the Completed tab.
const SPACE_ONLY_SERVICE_REGEX = /only[\s-]*space/i;
const DELIVERABLE_FIELDS = [
  { key: 'podcastDraft', payloadKey: 'podcast_draft', label: 'Podcast Draft' },
  { key: 'podcastEdit', payloadKey: 'podcast_edit', label: 'Podcast Edit' },
  { key: 'reelDraft', payloadKey: 'reel_draft', label: 'Reel Draft' },
  { key: 'reelEdit', payloadKey: 'reel_edit', label: 'Reel Edit' },
  { key: 'longFormatVideo', payloadKey: 'long_format_video', label: 'Long Format Video' },
  { key: 'teaserDemo', payloadKey: 'teaser_demo', label: 'Teaser Demo' },
  { key: 'teaser', payloadKey: 'teaser', label: 'Teaser' },
  { key: 'thumbnail', payloadKey: 'thumbnail', label: 'Thumbnail' },
] as const;

type DeliverableKey = (typeof DELIVERABLE_FIELDS)[number]['key'];

type DeliverableValues = Record<DeliverableKey, string>;

type EditorWorkload = {
  editorName: string;
  activeProjects: number;
  totalDeliverables: number;
} & Partial<DeliverableValues>;

const DEFAULT_DELIVERABLES: DeliverableValues = {
  podcastDraft: '0',
  podcastEdit: '0',
  reelDraft: '0',
  reelEdit: '0',
  longFormatVideo: '0',
  teaserDemo: '0',
  teaser: '0',
  thumbnail: '0',
};

const ASSIGNMENT_DELIVERABLE_FIELDS = [
  { key: 'podcastEdit', label: 'Podcast Edit', taskType: 'podcast_edit' },
  { key: 'teaserEdit', label: 'Teaser Edit', taskType: 'teaser_edit' },
  { key: 'reelEdit', label: 'Reel Edit', taskType: 'reel_edit' },
  { key: 'thumbnailEdit', label: 'Thumbnail Edit', taskType: 'thumbnail_edit' },
  { key: 'longFormatVideo', label: 'Long Form Edit', taskType: 'long_format_video', durationKey: 'longFormatDuration' },
  { key: 'shortFormatVideo', label: 'Short Form Edit', taskType: 'short_format_video', durationKey: 'shortFormatDuration' },
] as const;

type AssignmentDeliverableKey = (typeof ASSIGNMENT_DELIVERABLE_FIELDS)[number]['key'];

type AssignmentDeliverableValues = Record<AssignmentDeliverableKey, string> & {
  longFormatDuration: string;
  shortFormatDuration: string;
};

const DEFAULT_ASSIGNMENT_DELIVERABLES: AssignmentDeliverableValues = {
  podcastEdit: '0',
  teaserEdit: '0',
  reelEdit: '0',
  thumbnailEdit: '0',
  longFormatVideo: '0',
  longFormatDuration: '',
  shortFormatVideo: '0',
  shortFormatDuration: '',
};

function normalizeQuantity(value: unknown) {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed) || parsed < 0) return '0';
  return String(Math.floor(parsed));
}


function leadDeliverables(lead: Lead | undefined): DeliverableValues {
  if (!lead) return { ...DEFAULT_DELIVERABLES };
  return {
    podcastDraft: normalizeQuantity(lead.podcastDraft),
    podcastEdit: normalizeQuantity(lead.podcastEdit),
    reelDraft: normalizeQuantity(lead.reelDraft),
    reelEdit: normalizeQuantity(lead.reelEdit),
    longFormatVideo: normalizeQuantity(lead.longFormatVideo),
    teaserDemo: normalizeQuantity(lead.teaserDemo),
    teaser: normalizeQuantity(lead.teaser),
    thumbnail: normalizeQuantity(lead.thumbnail),
  };
}

function leadAssignmentDeliverables(lead: Lead | undefined, shoot?: Shoot, upsell?: UpsellCrossSellEntry): AssignmentDeliverableValues {
  if (!lead && !upsell) return { ...DEFAULT_ASSIGNMENT_DELIVERABLES };
  
  // If we have a shoot with a deliverableSetIndex and the lead/upsell has deliverableSets array
  if (shoot && shoot.deliverableSetIndex != null && String(shoot.deliverableSetIndex) !== '') {
    let dsIndex = Number(shoot.deliverableSetIndex);
    if (dsIndex >= 100) dsIndex = dsIndex % 100;
    const deliverableSets = upsell?.deliverableSets || (upsell as any)?.deliverable_sets || lead?.deliverableSets || (lead as any)?.deliverable_sets;
    if (deliverableSets && deliverableSets[dsIndex]) {
      const set = deliverableSets[dsIndex];
      return {
        podcastEdit: normalizeQuantity(set.podcastEdit || '0'),
        teaserEdit: normalizeQuantity(set.teaserEdit || '0'),
        reelEdit: normalizeQuantity(set.reelEdit || '0'),
      thumbnailEdit: normalizeQuantity(set.thumbnailEdit || '0'),
      longFormatVideo: normalizeQuantity(set.longFormatVideo || '0'),
      longFormatDuration: set.longFormatDuration ?? '',
      shortFormatVideo: normalizeQuantity(set.shortFormatVideo || '0'),
      shortFormatDuration: set.shortFormatDuration ?? '',
    };
  }
}

// Fallback to legacy flat fields for old shoots
  return {
    podcastEdit: normalizeQuantity(lead?.podcastEdit),
    teaserEdit: normalizeQuantity(lead?.teaserEdit),
    reelEdit: normalizeQuantity(lead?.reelEdit),
    thumbnailEdit: normalizeQuantity(lead?.thumbnailEdit),
    longFormatVideo: normalizeQuantity(lead?.longFormatVideo),
    longFormatDuration: lead?.longFormatDuration ?? '',
    shortFormatVideo: normalizeQuantity(lead?.shortFormatVideo),
    shortFormatDuration: lead?.shortFormatDuration ?? '',
  };
}

function workloadLevel(total: number) {
  if (total <= 0) return 'Free';
  if (total <= 5) return 'Low';
  if (total <= 15) return 'Medium';
  return 'High';
}

function workloadBadgeClass(level: string) {
  if (level === 'Free') return 'border-success/40 bg-success/15 text-success';
  if (level === 'Low') return 'border-info/40 bg-info/15 text-info';
  if (level === 'Medium') return 'border-warning/40 bg-warning/15 text-warning';
  return 'border-danger/40 bg-danger/15 text-danger';
}


function workloadForEditor(workloads: EditorWorkload[], editorName: string) {
  return workloads.find(
    (item) => (item.editorName || '').trim().toLowerCase() === (editorName || '').trim().toLowerCase()
  );
}

function isTrue(value: unknown) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

function editorDropdownLabel(workloads: EditorWorkload[], editorName: string) {
  const workload = workloadForEditor(workloads, editorName);
  if (!workload) return editorName;

  const total = workload.totalDeliverables;
  const level = workloadLevel(total);
  return level === 'Free' ? `${editorName} (Free)` : `${editorName} (${level} - ${total})`;
}



function WorkloadBreakdown({ workload }: { workload: EditorWorkload }) {
  const items = [
    Number(workload.podcastDraft || 0) || Number(workload.podcastEdit || 0)
      ? `Podcast: ${workload.podcastDraft || '0'} drafts, ${workload.podcastEdit || '0'} edits`
      : '',
    Number(workload.reelDraft || 0) || Number(workload.reelEdit || 0)
      ? `Reels: ${workload.reelDraft || '0'} drafts, ${workload.reelEdit || '0'} edits`
      : '',
    Number(workload.longFormatVideo || 0)
      ? `Long Format: ${workload.longFormatVideo}`
      : '',
    Number(workload.teaserDemo || 0) || Number(workload.teaser || 0)
      ? `Teasers: ${workload.teaserDemo || '0'} demos, ${workload.teaser || '0'} final`
      : '',
    Number(workload.thumbnail || 0) ? `Thumbnails: ${workload.thumbnail}` : '',
  ].filter(Boolean);

  if (items.length === 0) {
    return <p className="text-xs text-muted-foreground">No active deliverables.</p>;
  }

  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
        <p key={item}>{item}</p>
      ))}
    </div>
  );
}

export default function ManagerPage() {
  const { user, users } = useAuth();

  const editors = useMemo(() => {
    const list = users.filter((u) => u.role === 'editor' && u.isActive !== false);
    return list.length > 0 ? list.map(u => ({ name: u.name, email: u.email })) : [
      { name: 'Shubham Singh Rana', email: 'mamgai75@gmail.com' },
      { name: 'Deepak Sharma', email: 'mamgai75@gmail.com' }
    ];
  }, [users]);

  const marketingMembers = useMemo(() => {
    const list = users.filter((u) => u.role === 'marketing' && u.isActive !== false);
    return list.map(u => ({ name: u.name, email: u.email }));
  }, [users]);

  const [loading, setLoading] = useState(true);
  const [shoots, setShoots] = useState<Shoot[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [editing, setEditing] = useState<EditingProject[]>([]);
  const [marketingTasks, setMarketingTasks] = useState<any[]>([]);
  const [editorWorkload, setEditorWorkload] = useState<EditorWorkload[]>([]);
  const [assignShoot, setAssignShoot] = useState<Shoot | null>(null);
  const [assigningEditor, setAssigningEditor] = useState(false);
  const [sendingDraftId, setSendingDraftId] = useState<string | null>(null);
  const [approvingExtraId, setApprovingExtraId] = useState<string | null>(null);
  const [feedbackTask, setFeedbackTask] = useState<any | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [confirmMarketingAssign, setConfirmMarketingAssign] = useState<{taskId: string, assigneeName: string} | null>(null);
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [extraCosts, setExtraCosts] = useState<Record<string, string>>({});
  const [extraFeedback, setExtraFeedback] = useState<Record<string, string>>({});
  type AssignmentSplit = { quantity: number; editorName: string };
  const [serviceAssignments, setServiceAssignments] = useState<Record<string, AssignmentSplit[]>>({});
  const [assignmentErrors, setAssignmentErrors] = useState<Record<string, string>>({});
  const [revisionRevenue, setRevisionRevenue] = useState(0);
  const [activeTab, setActiveTab] = useState('assign_editor');
  // Links from Today open the tab where the work is.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab) setActiveTab(tab);
  }, []);
  const [upsellEntries, setUpsellEntries] = useState<UpsellCrossSellEntry[]>([]);

  const [footageReadyPage, setFootageReadyPage] = useState(1);
  const [draftReadyPage, setDraftReadyPage] = useState(1);
  const [withClientPage, setWithClientPage] = useState(1);
  const [extraRevisionNeededPage, setExtraRevisionNeededPage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  
  const [assignForm, setAssignForm] = useState({
    serviceType: '',
    dataLink: '',
    managerComment: '',
    ...DEFAULT_ASSIGNMENT_DELIVERABLES,
  });

  useEffect(() => {
    let mounted = true;

    async function fetchDashboardData() {
      try {
        const [shootResponse, editingResponse, leadResponse, revenueResponse, marketingResponse, upsellResponse] = await Promise.all([
          fetch('/api/shoots?managerView=true', { cache: 'no-store' }),
          fetch('/api/editing?managerView=true', { cache: 'no-store' }),
          fetch('/api/clients?managerView=true', { cache: 'no-store' }),
          fetch('/api/dashboard/revenue', { cache: 'no-store' }),
          fetch('/api/marketing?status=Unassigned', { cache: 'no-store' }),
          fetch('/api/upsell-crosssell', { cache: 'no-store' }),
        ]);
        const [shootData, editingData, leadData, revenueData, marketingData, upsellData] = await Promise.all([
          shootResponse.json(),
          editingResponse.json(),
          leadResponse.json(),
          revenueResponse.ok ? revenueResponse.json() : Promise.resolve(null),
          marketingResponse.ok ? marketingResponse.json() : Promise.resolve(null),
          upsellResponse.ok ? upsellResponse.json() : Promise.resolve(null),
        ]);
        if (!mounted) return;
        if (shootResponse.ok) setShoots(shootData.shoots ?? []);
        if (editingResponse.ok) {
          const rawProjects = editingData.editingProjects ?? editingData.editing ?? [];
          const tasks = editingData.tasks ?? [];
          const parentEditIds = new Set(tasks.map((t: any) => t.editId));
          const projects = rawProjects.filter((p: any) => !parentEditIds.has(p.editId));
          const mappedTasks = tasks.map((t: any) => ({
            editId: t.taskId || t._id || Math.random().toString(),
            shootId: t.shootId || t.shoot_id || '',
            leadId: t.leadId || t.lead_id || '',
            emailId: t.emailId || t.email_id || t.clientEmailId || t.client_email_id || '',
            clientName: t.clientName || t.client_name || '',
            editorName: t.assignedToName || t.editor_name || '',
            serviceType: t.taskLabel || t.taskType || t.serviceType || t.task_type || '',
            status: t.status || 'Assigned',
            deadlineAt: t.deadlineAt || t.deadline_at || '',
            currentDraftLink: t.draftLink || t.draft_link || '',
            revisionCount: t.revisionCount || 0,
            maxFreeRevisions: t.maxFreeRevisions || 0,
            extraRevisionApproved: t.extraRevisionApproved || false,
            extraRevisionCost: t.extraRevisionCost || "0",
            editorComment: t.editorComment || '',
            episodeLabel: t.episodeLabel || '',
            draftSentToClientAt: t.draftSentToClientAt || '',
            draftResentAt: t.draftResentAt || ''
          }));
          setEditing([...projects, ...mappedTasks]);
        }
        if (leadResponse.ok) setLeads(leadData.leads ?? []);
        if (revenueData && revenueData.data && revenueData.data.metrics) {
          setRevisionRevenue(revenueData.data.metrics.revisionAddonRevenue ?? 0);
        }
        if (marketingData && marketingData.data && marketingData.data.tasks) {
          setMarketingTasks(marketingData.data.tasks);
        }
        if (upsellData && upsellData.data && upsellData.data.entries) {
          setUpsellEntries(upsellData.data.entries);
        }
      } catch (error) {
        console.error('Failed to fetch manager dashboard data:', error);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    fetchDashboardData();
    const interval = setInterval(fetchDashboardData, 30000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  const refreshShoots = async () => {
    const response = await authFetch('/api/shoots?managerView=true', { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.ok) setShoots(data.shoots ?? []);
  };

  const editingRef = useRef(editing);
  const editorsRef = useRef(editors);

  useEffect(() => {
    editingRef.current = editing;
    editorsRef.current = editors;
  }, [editing, editors]);

  useEffect(() => {
    let mounted = true;

    async function fetchEditorWorkload() {
      try {
        const response = await authFetch(EDITOR_WORKLOAD_URL, { cache: 'no-store' });
        const data = await response.json();
        if (!mounted) return;

        if (response.ok && Array.isArray(data.workloads)) {
          setEditorWorkload(data.workloads);
        } else {
          setEditorWorkload([]);
        }
      } catch (error) {
        console.error('Failed to fetch editor workload:', error);
        if (mounted) {
          setEditorWorkload([]);
        }
      }
    }

    fetchEditorWorkload();
    const interval = setInterval(fetchEditorWorkload, 60000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  // Upsell & Cross-Sell pipeline (isolated from the main CRM data for tracking purposes only)
  const refreshUpsells = async () => {
    try {
      const listRes = await authFetch('/api/upsell-crosssell', { cache: 'no-store' });
      const listPayload = await listRes.json().catch(() => ({}));
      if (listRes.ok) setUpsellEntries(listPayload.data?.entries ?? []);
    } catch (error) {
      console.error('Failed to fetch upsell/cross-sell entries:', error);
    }
  };

  useEffect(() => {
    refreshUpsells();
    const interval = setInterval(refreshUpsells, 60000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const refreshEditing = async (): Promise<EditingProject[] | null> => {
    const response = await authFetch('/api/editing', { cache: 'no-store' });
    const data = await response.json();
    if (response.ok) {
      const rawProjects = data.editingProjects ?? data.editing ?? [];
      const tasks = data.tasks ?? [];
      const parentEditIds = new Set(tasks.map((t: any) => t.editId));
      const projects = rawProjects.filter((p: any) => !parentEditIds.has(p.editId));
      const mappedTasks = tasks.map((t: any) => ({
        ...t,
        editId: t.taskId || t._id || Math.random().toString(),
        shootId: t.shootId || t.shoot_id,
        clientName: t.clientName || t.client_name || '',
        editorName: t.assignedToName || t.editor_name || '',
        serviceType: t.taskLabel || t.taskType || t.serviceType || t.task_type || '',
        status: t.status || 'Assigned',
        deadlineAt: t.deadlineAt || t.deadline_at || '',
        currentDraftLink: t.draftLink || t.draft_link || '',
        revisionCount: t.revisionCount || 0,
        maxFreeRevisions: t.maxFreeRevisions || 0,
        editorComment: t.editorComment || '',
      }));
      const mappedProjects = projects.map((p: any) => ({
        ...p,
        editId: p.editId || p._id || Math.random().toString(),
      }));
      setEditing([...mappedProjects, ...mappedTasks]);
      return [...mappedProjects, ...mappedTasks];
    }
    return null;
  };

  const refreshMarketing = async () => {
    const response = await authFetch('/api/marketing?status=Unassigned', { cache: 'no-store' });
    const data = await response.json();
    if (response.ok && data.data && data.data.tasks) {
      setMarketingTasks(data.data.tasks);
    }
  };

  const handleAssignMarketing = async (taskId: string, assigneeName: string) => {
    const member = marketingMembers.find((item) => item.name === assigneeName);
    if (!member) return;
    
    try {
      const response = await authFetch(`/api/marketing/${taskId}/assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedToName: member.name, assignedToEmail: member.email }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to assign task');
      toast.success('Marketing task assigned');
      await refreshMarketing();
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : 'Failed to assign marketing task');
    }
  };

  const openAssignShoot = (shoot: Shoot) => {
    const lead = leads.find((item) => item.leadId === shoot.leadId);
    let upsell: UpsellCrossSellEntry | undefined;
    
    let resolvedServiceType = lead?.servicePitched ?? '';
    if (shoot.upsellCrossSellId) {
      upsell = upsellEntries.find(e => e._id === shoot.upsellCrossSellId);
    }

    if (shoot.deliverableSetIndex != null && String(shoot.deliverableSetIndex) !== '') {
      let dsIndex = Number(shoot.deliverableSetIndex);
      if (dsIndex >= 100) dsIndex = dsIndex % 100;
      const deliverableSets = upsell?.deliverableSets || (upsell as any)?.deliverable_sets || lead?.deliverableSets || (lead as any)?.deliverable_sets || [];
      if (deliverableSets[dsIndex] && deliverableSets[dsIndex].serviceName) {
        resolvedServiceType = deliverableSets[dsIndex].serviceName;
      }
    }
    
    setAssignShoot(shoot);
    setAssignForm({
      serviceType: isTrue(shoot.isEditingOnly)
        ? (upsell?.notes?.trim() || lead?.serviceNotes?.trim() || resolvedServiceType || 'Only Editing')
        : resolvedServiceType,
      dataLink: shoot.dataLink,
      managerComment: '',
      ...leadAssignmentDeliverables(lead, shoot, upsell),
    });
    setServiceAssignments({});
    setAssignmentErrors({});
  };

  const handleAssignEditor = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!assignShoot) return;

    const activeServices = ASSIGNMENT_DELIVERABLE_FIELDS.filter((field) => Number(normalizeQuantity(assignForm[field.key])) > 0);
    let hasError = false;
    const newErrors: Record<string, string> = {};
    
    const validateSplits = (key: string, requiredQty: number) => {
      const splits = serviceAssignments[key] || [];
      if (splits.length === 0) {
        newErrors[key] = 'Assign an editor';
        hasError = true;
        return;
      }
      const sum = splits.reduce((acc, split) => acc + (Number(split.quantity) || 0), 0);
      if (sum !== requiredQty) {
        newErrors[key] = `Assigned total (${sum}) must match required (${requiredQty})`;
        hasError = true;
      }
      if (splits.some(s => !s.editorName)) {
        newErrors[key] = 'Choose an editor for all splits';
        hasError = true;
      }
    };

    activeServices.forEach(field => validateSplits(field.key, Number(normalizeQuantity(assignForm[field.key]))));

    if (hasError) {
      setAssignmentErrors(newErrors);
      toast.error('Please fix assignment errors');
      return;
    }

    setAssigningEditor(true);
    try {
      const tasks: { task_type: string; quantity: number; task_label?: string; editor_name: string; editor_email: string }[] = [];
      
      activeServices.forEach((field) => {
        const splits = serviceAssignments[field.key] || [];
        let globalIndex = 1;
        splits.forEach((split) => {
          const editor = editors.find(e => e.name === split.editorName);
          for (let i = 0; i < split.quantity; i++) {
            tasks.push({
              task_type: field.taskType,
              quantity: 1,
              task_label: `${field.label} #${globalIndex}`,
              editor_name: editor?.name ?? '',
              editor_email: editor?.email ?? ''
            });
            globalIndex++;
          }
        });
      });


      await postWebhook('/assign-editor-tasks', {
        shoot_id: assignShoot.shootId,
        lead_id: assignShoot.leadId,
        client_name: assignShoot.clientName,
        email_id: assignShoot.emailId,
        client_email: assignShoot.emailId,
        data_link: assignForm.dataLink,
        service_type: assignForm.serviceType,
        tasks,
        manager_comment: assignForm.managerComment.trim(),
      });
      toast.success('Editor assigned!');
      setAssignShoot(null);
      await refreshEditing();
    } catch (error) {
      toast.error('Failed to assign editor', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setAssigningEditor(false);
    }
  };

  const submitManagerFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackTask) return;
    setSubmittingFeedback(true);
    try {
      const response = await authFetch('/api/editing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: feedbackTask.editId,
          status: 'Correction Requested',
          managerComment: feedbackText.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Failed to submit feedback');

      // Silently log a correction for tracking manager-to-editor feedback vs revisions
      await authFetch('/api/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: feedbackTask.leadId || feedbackTask.editId,
          editingTaskId: feedbackTask.editId,
          editorId: feedbackTask.editorEmail || '',
          editorName: feedbackTask.editorName || '',
          note: feedbackText.trim()
        })
      }).catch(err => console.error('Failed to log correction', err));

      toast.success('Feedback submitted to editor!');
      setFeedbackTask(null);
      setFeedbackText('');
      await refreshEditing();
    } catch (error) {
      toast.error('Could not submit feedback', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const emailDraft = (edit: EditingProject, clientEmail: string) =>
    postWebhook('/send-draft-to-client', {
      edit_id: edit.editId,
      client_name: edit.clientName,
      client_email: clientEmail,
      draft_link: edit.currentDraftLink,
      revision_count: edit.revisionCount,
      assigned_salesperson_email: findAssignedSalespersonEmail(edit, leads),
    });

  /** Emails the same draft of the same work item again. Nothing new is created and its step does not change. */
  const resendDraft = async (edit: EditingProject) => {
    const clientEmail = findClientEmail(edit, leads);
    if (!clientEmail) {
      toast.error('Client email is missing', { description: 'Add it to the client first.' });
      return;
    }
    setSendingDraftId(edit.editId);
    try {
      // The client may have answered since this list loaded.
      const latest = (await refreshEditing())?.find((item) => item.editId === edit.editId);
      if (!latest) throw new Error('This draft could not be checked. Please try again.');
      if (latest.status !== 'Draft Sent') {
        toast.info('The client has already answered this draft');
        return;
      }
      await emailDraft(latest, clientEmail);
      const saved = await authFetch('/api/editing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: edit.editId, draftResentAt: new Date().toISOString() }),
      });
      toast.success('Draft sent again', saved.ok ? undefined : { description: 'The date was not saved.' });
      await refreshEditing();
    } catch (error) {
      toast.error('The draft was not sent again', { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSendingDraftId(null);
    }
  };

  const sendDraftToClient = async (edit: EditingProject) => {
    const clientEmail = findClientEmail(edit, leads);
    if (!clientEmail) {
      toast.error('Client email is missing', {
        description: 'Add the client email to the lead or editing row before sending the draft.',
      });
      return;
    }

    setSendingDraftId(edit.editId);
    try {
      await emailDraft(edit, clientEmail);

      // Update the status in the database so it persists across refreshes
      await authFetch('/api/editing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: edit.editId, status: 'Draft Sent' })
      });

      toast.success('Draft sent to client!');
      setEditing((prev) =>
        prev.map((item) => (item.editId === edit.editId ? { ...item, status: 'Draft Sent' } : item))
      );
      await refreshEditing();
    } catch (error) {
      toast.error('Failed to send draft', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSendingDraftId(null);
    }
  };

  const approveExtraRevision = async (edit: EditingProject) => {
    setApprovingExtraId(edit.editId);
    try {
      const clientEmail = findClientEmail(edit, leads);
      const cost = Number(extraCosts[edit.editId] ?? edit.extraRevisionCost ?? 0);

      if (cost > 0) {
        await postWebhook('/revision-addon', {
          edit_id: edit.editId,
          lead_id: edit.leadId,
          client_name: edit.clientName,
          client_email: clientEmail,
          manager_email: user?.email,
          extra_revision_cost: cost,
          feedback: extraFeedback[edit.editId] ?? '',
        });
      }
      
      // Update the status in the database so it persists across refreshes
      await authFetch('/api/editing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          taskId: edit.editId, 
          status: cost > 0 ? 'Extra Revision Approved' : 'In Revision',
          extraRevisionApproved: cost > 0,
          extraRevisionCost: cost,
          addonPaymentStatus: cost > 0 ? 'price_set' : undefined,
          managerComment: extraFeedback[edit.editId] ?? ''
        })
      });

      toast.success(cost > 0 ? 'Extra revision approved, client notified for payment!' : 'Extra revision approved, editor notified!');
      setEditing((prev) =>
        prev.map((item) =>
          item.editId === edit.editId
            ? {
                ...item,
                status: cost > 0 ? 'Extra Revision Approved' : 'In Revision',
                extraRevisionApproved: cost > 0,
                addonPaymentStatus: cost > 0 ? 'price_set' : item.addonPaymentStatus,
                revisionFeedback: extraFeedback[edit.editId] ?? item.revisionFeedback,
              }
            : item
        )
      );
      setExtraFeedback((prev) => ({ ...prev, [edit.editId]: '' }));
      await refreshEditing();
    } catch (error) {
      toast.error('Failed to approve extra revision', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setApprovingExtraId(null);
    }
  };

  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  const [finalDraftLinks, setFinalDraftLinks] = useState<Record<string, string>>({});

  const sendFinalDelivery = async (edit: EditingProject, type: 'video' | 'hard_drive') => {
    setDeliveringId(edit.editId);
    try {
      // Sending again only repeats the email.
      if (edit.status !== 'Completed') {
        await authFetch('/api/editing', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskId: edit.editId,
            status: 'Completed'
          })
        });
      }
      
      const draftLinkToSend = finalDraftLinks[edit.editId] ?? edit.currentDraftLink ?? edit.dataLink;
      const endpoint = type === 'video' ? '/send-final-video' : '/hard-drive-handover';
      await postWebhook(endpoint, {
        edit_id: edit.editId,
        client_name: edit.clientName,
        client_email: edit.emailId,
        service_type: edit.serviceType,
        editor_name: edit.editorName,
        draft_link: draftLinkToSend
      });
      
      toast.success(type === 'video' ? 'Final video email sent!' : 'Handover email sent!');
      await refreshEditing();
    } catch (error) {
      toast.error('Delivery failed', { description: error instanceof Error ? error.message : 'Unknown error' });
    } finally {
      setDeliveringId(null);
    }
  };

  const activeProjects = leads.filter(
    (lead) => lead.proposalAccepted && !['closed', 'delivered'].includes(lead.status?.trim().toLowerCase() || '')
  ).length;
  // Oldest first: those clients need a nudge.
  const withClient = editing
    .filter((edit) => edit.status === 'Draft Sent')
    .sort((a, b) => (a.draftSentToClientAt || '').localeCompare(b.draftSentToClientAt || ''));
  const clientsPending = new Set(withClient.map((edit) => edit.leadId || edit.clientName)).size;
  const availableEditors = editorWorkload.filter((workload) => workloadLevel(workload.totalDeliverables) === 'Free').length;
  // Detects "Only space" (studio rental) shoots. Fast path: the serviceName
  // stored on the shoot; fallback for legacy shoots resolves the service from
  // the lead's / upsell entry's deliverable sets via deliverableSetIndex;
  // final fallback is the empty-time-window signature (space-only bookings are
  // the only shoots stored with a date but no start/end times).
  const isSpaceOnlyShoot = useCallback((shoot: Shoot) => {
    const stored = String(shoot.serviceName || '').trim();
    if (stored) return SPACE_ONLY_SERVICE_REGEX.test(stored);
    let idx = Number(shoot.deliverableSetIndex ?? 0);
    if (!Number.isFinite(idx) || idx < 0) idx = 0;
    if (idx >= 100) idx = idx % 100;
    const upsell = shoot.upsellCrossSellId
      ? upsellEntries.find((e) => e._id === shoot.upsellCrossSellId)
      : undefined;
    const lead = leads.find((l) => l.leadId === shoot.leadId);
    const sets =
      upsell?.deliverableSets || (upsell as any)?.deliverable_sets ||
      lead?.deliverableSets || (lead as any)?.deliverable_sets || [];
    if (SPACE_ONLY_SERVICE_REGEX.test(String(sets[idx]?.serviceName || ''))) return true;
    // Empty-time-window signature (editing-only placeholders also have empty
    // times but are flagged isEditingOnly and have no shootDate).
    return !isTrue(shoot.isEditingOnly) && Boolean(shoot.shootDate) && !shoot.shootStartTime && !shoot.shootEndTime;
  }, [leads, upsellEntries]);
  const footageReady = useMemo(
    () => {
      const assignedShootIds = new Set(editing.map((edit) => edit.shootId).filter(Boolean));
      return shoots.filter(
        (shoot) =>
          isTrue(shoot.driveLinkUploaded) &&
          !assignedShootIds.has(shoot.shootId) &&
          // "Only space" bookings need no editing — they go straight to Completed.
          !isSpaceOnlyShoot(shoot)
      );
    },
    [editing, shoots, isSpaceOnlyShoot]
  );
  // Space-only shoots whose footage drive link has been uploaded — these are
  // fully done (no editing) and are listed in the Completed tab.
  const spaceOnlyCompleted = useMemo(
    () => shoots.filter((shoot) => isSpaceOnlyShoot(shoot) && isTrue(shoot.driveLinkUploaded)),
    [shoots, isSpaceOnlyShoot]
  );
  const inEditing = editing.filter((edit) => ['Editing', 'Assigned', 'In Progress', 'Correction Requested'].includes(edit.status));
  const draftReady = editing.filter((edit) => edit.status === 'Draft Ready');
  const addonsWaiting = billableAddons(shoots).filter(addonNeedsAction).length;
  const extraRevisionNeeded = editing.filter(isExtraRevisionNeeded);
  const finishedEdits = editing.filter((edit) => ['Client Satisfied', 'Completed'].includes(edit.status));

  if (loading) {
    return <ManagerShimmer />;
  }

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

  return (
    <div>
      <PageHeader title="Production" description="From uploaded footage to final delivery" />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Active projects" value={activeProjects} />
        <StatCard
          title="Pending with client"
          value={withClient.length}
          description={withClient.length > 0 ? `${clientsPending} ${clientsPending === 1 ? 'client' : 'clients'}` : undefined}
          onClick={() => setActiveTab('with_client')}
        />
        <StatCard title="Editors free" value={availableEditors} />
        <StatCard title="Earned from extra revisions" value={formatINR(revisionRevenue)} />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="tabs-scroll-container mb-6 border-b">
          <TabsList className="flex w-max border-b-0">
            {[
              { value: 'assign_editor', label: 'Assign editors', count: footageReady.length },
              { value: 'task_board', label: 'Task board' },
              { value: 'verify_editor_work', label: 'Review drafts', count: draftReady.length },
              { value: 'with_client', label: 'Pending with client', count: withClient.length },
              { value: 'revision_approval', label: 'Extra revisions', count: extraRevisionNeeded.length },
              { value: 'extra_equipment', label: 'Extra equipment', count: addonsWaiting },
              { value: 'completed', label: 'Deliver', count: finishedEdits.length + spaceOnlyCompleted.length },
              { value: 'assign_marketing', label: 'Marketing', count: marketingTasks.length },
              { value: 'editor_workload', label: 'Workload' },
            ].map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="shrink-0">
                {t.label}
                {t.count ? <span className="ml-1.5 tabular-nums text-muted-foreground">{t.count}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="assign_editor" className="mt-0">
          <Card className="mb-6">
        <CardContent className="divide-y p-0">
          {footageReady.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">
              No uploaded footage waiting for review.
            </p>
          ) : (
            footageReady.slice((footageReadyPage - 1) * 10, footageReadyPage * 10).map((shoot) => (
              <div
                key={shoot.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{shoot.clientName || 'Untitled shoot'}</p>
                    {isTrue(shoot.isEditingOnly) && (
                      <Badge className="bg-info/15 text-info border-info/30">
                        Editing only
                      </Badge>
                    )}
                    {isTrue(shoot.editedByShootTeam) && (
                      <Badge className="bg-warning/15 text-warning border-warning/30">
                        Changed on shoot
                      </Badge>
                    )}
                  </div>
                  <p className="text-[13px] text-muted-foreground">
                    {isTrue(shoot.isEditingOnly)
                      ? 'Editing-only project'
                      : `${formatDate(shoot.shootDate)}, ${shoot.shootMemberName || 'No shoot member'}`}
                  </p>
                  {isTrue(shoot.editedByShootTeam) && (
                    <p className="text-xs text-warning">
                      Additional cost: {formatINR(Number(shoot.additionalCost || 0))}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" asChild disabled={!shoot.dataLink}>
                    <a href={shoot.dataLink} target="_blank" rel="noreferrer">
                      View footage <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                    </a>
                  </Button>
                  <Button size="sm" onClick={() => openAssignShoot(shoot)}>
                    Assign editor
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
      {renderPagination(footageReadyPage, setFootageReadyPage, footageReady.length)}
    </TabsContent>

    <TabsContent value="assign_marketing" className="mt-0">
      <Card className="mb-6">
        <CardContent className="divide-y p-0">
          {marketingTasks.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">
              No marketing tasks waiting for assignment.
            </p>
          ) : (
            marketingTasks.map((task) => (
              <div
                key={task.taskId}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{task.clientName || 'Untitled client'}</p>
                  
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select onValueChange={(val) => setConfirmMarketingAssign({ taskId: task.taskId, assigneeName: val })}>
                    <SelectTrigger className="w-[180px] h-8 text-xs">
                      <SelectValue placeholder="Assign team member" />
                    </SelectTrigger>
                    <SelectContent>
                      {marketingMembers.map((member) => (
                        <SelectItem key={member.name} value={member.name}>
                          {member.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="task_board" className="mt-0">
      <ManagerTaskBoard editors={editors} canReallocate={user?.role === 'manager' || user?.role === 'admin' || user?.role === 'super_admin'} />
    </TabsContent>

    <TabsContent value="editor_workload" className="mt-0">

      <Card className="mb-6">
        <CardContent className="p-5">
          {editorWorkload.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">
              No workload data available yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {editorWorkload.map((workload) => {
                const level = workloadLevel(workload.totalDeliverables);
                return (
                  <div key={workload.editorName} className="rounded-md border border-border p-3 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-base font-semibold">{workload.editorName}</p>
                      <Badge className={workloadBadgeClass(level)}>{level}</Badge>
                    </div>
                    <p className="text-[13px] text-muted-foreground">
                      Active projects: {workload.activeProjects}
                    </p>
                    <WorkloadBreakdown workload={workload} />
                    <p className="text-sm font-medium">
                      Total deliverables: {workload.totalDeliverables}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="verify_editor_work" className="mt-0">
      <Card className="mb-6">
        <CardContent className="divide-y p-0">
          {draftReady.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">No drafts ready for manager review.</p>
          ) : (
            (() => {
              const grouped = draftReady.reduce((acc, edit) => {
                const client = edit.clientName || 'Unknown Client';
                if (!acc[client]) acc[client] = [];
                acc[client].push(edit);
                return acc;
              }, {} as Record<string, EditingProject[]>);
              
              const clientKeys = Object.keys(grouped);
              const paginatedKeys = clientKeys.slice((draftReadyPage - 1) * 10, draftReadyPage * 10);
              
              return (
                <div className="space-y-4">
                  <Accordion type="multiple" defaultValue={paginatedKeys} className="w-full divide-y">
                    {paginatedKeys.map(client => {
                      const drafts = grouped[client];
                      return (
                <AccordionItem key={client} value={client} className="border-0">
                  <AccordionTrigger className="px-5 py-4 hover:no-underline">
                    <div className="flex items-center gap-2 font-semibold">
                      {client}
                      <Badge variant="secondary" className="ml-2">{drafts.length}</Badge>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="px-5 pb-5">
                    <div className="space-y-3">
                      {drafts.map((edit) => (
                        <div key={edit.editId} className="grid gap-3 lg:grid-cols-[1.2fr_1fr_auto] lg:items-center">
                          <div>
                            <p className="text-sm font-medium">{edit.clientName}</p>
                            <p className="text-[13px] text-muted-foreground">{edit.editorName}, {edit.serviceType || 'Edit'}</p>
                            {edit.editorComment && (
                              <div className="mt-2 max-w-sm">
                                <p className="text-[13px]">
                                  <span className="text-muted-foreground">Note:</span> {edit.editorComment}
                                </p>
                              </div>
                            )}
                          </div>
                          <p className="text-[13px] text-muted-foreground">{edit.deadlineAt ? `Due ${formatDate(edit.deadlineAt.slice(0, 10))}` : 'No deadline'}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button variant="outline" size="sm" asChild disabled={!edit.currentDraftLink}>
                              <a href={edit.currentDraftLink} target="_blank" rel="noreferrer">
                                View draft <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                              </a>
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => { setFeedbackTask(edit); setFeedbackText(''); }}>
                              Ask for changes
                            </Button>
                            <Button size="sm" onClick={() => sendDraftToClient(edit)} disabled={sendingDraftId === edit.editId}>
                              {sendingDraftId === edit.editId && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                              Send to client
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </AccordionContent>
                      </AccordionItem>
                    );
                  })}
                  </Accordion>
                  {renderPagination(draftReadyPage, setDraftReadyPage, clientKeys.length)}
                </div>
              );
            })()
          )}
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="with_client" className="mt-0">
      <Card className="mb-6">
        <CardContent className="divide-y p-0">
          {withClient.length === 0 ? (
            <p className="px-5 py-8 text-center text-muted-foreground">No drafts are waiting on a client.</p>
          ) : (
            withClient.slice((withClientPage - 1) * 10, withClientPage * 10).map((edit) => (
              <div key={edit.editId} className="grid gap-3 px-5 py-4 lg:grid-cols-[1.2fr_1fr_auto] lg:items-center">
                <div>
                  <p className="font-medium">{edit.clientName || 'Unnamed client'}</p>
                  <p className="text-[13px] text-muted-foreground">
                    {[edit.serviceType || 'Edit', edit.episodeLabel, edit.editorName].filter(Boolean).join(', ')}
                  </p>
                </div>
                <p className="text-[13px] text-muted-foreground">
                  {edit.draftSentToClientAt ? `Sent ${formatDate(edit.draftSentToClientAt)}` : 'Sent date not recorded'}
                  {edit.draftResentAt ? `, resent ${formatDate(edit.draftResentAt)}` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {edit.currentDraftLink && (
                    <Button variant="outline" size="sm" asChild>
                      <a href={edit.currentDraftLink} target="_blank" rel="noreferrer">
                        View draft <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                  <Button size="sm" onClick={() => resendDraft(edit)} disabled={sendingDraftId === edit.editId || !edit.currentDraftLink}>
                    {sendingDraftId === edit.editId && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Resend
                  </Button>
                </div>
              </div>
            ))
          )}
          {renderPagination(withClientPage, setWithClientPage, withClient.length)}
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="revision_approval" className="mt-0">
      <Card className="mb-6">
        <CardContent className="p-5">
          {extraRevisionNeeded.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">No extra revision approvals pending.</p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                {extraRevisionNeeded.slice((extraRevisionNeededPage - 1) * 10, extraRevisionNeededPage * 10).map((edit) => (
              <div key={edit.editId} className="flex flex-col gap-3 border-b pb-5 last:border-b-0 last:pb-0">
                <div className="grid gap-3 lg:grid-cols-[1.2fr_1fr_auto] lg:items-center">
                  <div>
                    <p className="text-sm font-medium">{edit.clientName}</p>
                    <p className="text-[13px] text-muted-foreground">{edit.editorName} · Revision {edit.revisionCount}/{edit.maxFreeRevisions}</p>
                  </div>
                  <Badge className="w-fit border-warning/40 bg-warning/15 text-warning">Needs approval</Badge>
                  <Button size="sm" onClick={() => approveExtraRevision(edit)} disabled={approvingExtraId === edit.editId}>
                    Approve revision
                  </Button>
                </div>
                <div className="space-y-1.5 ">
                  <Label htmlFor={`extra-cost-${edit.editId}`} className="text-[13px] text-muted-foreground">Extra charge in rupees</Label>
                  <Input
                    id={`extra-cost-${edit.editId}`}
                    type="number"
                    placeholder="Leave empty if free"
                    value={extraCosts[edit.editId] ?? ''}
                    onChange={(event) =>
                      setExtraCosts((prev) => ({ ...prev, [edit.editId]: event.target.value }))
                    }
                    className=""
                  />
                </div>
                <div className="space-y-1.5 ">
                  <Label htmlFor={`extra-feedback-${edit.editId}`} className="text-[13px] text-muted-foreground">What the editor should change</Label>
                  <Textarea
                    id={`extra-feedback-${edit.editId}`}
                    placeholder=""
                    rows={2}
                    value={extraFeedback[edit.editId] ?? ''}
                    onChange={(event) =>
                      setExtraFeedback((prev) => ({ ...prev, [edit.editId]: event.target.value }))
                    }
                    className=""
                  />
                </div>
              </div>
            ))}
            </div>
            {renderPagination(extraRevisionNeededPage, setExtraRevisionNeededPage, extraRevisionNeeded.length)}
          </div>
          )}
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="extra_equipment" className="mt-0">
      <p className="mb-3 text-muted-foreground">
        Equipment and time used beyond the booking. Send the client a price, then check the payment screenshot.
      </p>
      <ShootAddons shoots={shoots} leads={leads} onRefresh={refreshShoots} />
    </TabsContent>

    <TabsContent value="completed" className="mt-0">
      <Card className="mb-6">
        <CardContent className="p-5">
          {finishedEdits.length === 0 && spaceOnlyCompleted.length === 0 ? (
            <p className="text-sm text-muted-foreground px-5 py-8 text-center">No completed tasks pending final delivery.</p>
          ) : (
            <div className="space-y-4">
              {/* "Only space" (studio rental) bookings land here directly after
                  the footage drive link is uploaded — no editing is involved. */}
              {spaceOnlyCompleted.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[13px] text-muted-foreground">Studio-only bookings, no editing needed</p>
                  {spaceOnlyCompleted.map((shoot) => (
                    <div key={shoot.id} className="flex flex-col gap-3 border-t py-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{shoot.clientName || 'Untitled shoot'}</p>
                          <Badge className="bg-info/15 text-info border-info/30">Studio only</Badge>
                        </div>
                        <p className="text-[13px] text-muted-foreground">
                          {formatDate(shoot.shootDate)}, {shoot.shootMemberName || 'No shoot member'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" asChild disabled={!shoot.dataLink}>
                          <a href={shoot.dataLink} target="_blank" rel="noreferrer">
                            View footage <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {finishedEdits.length > 0 && (
              <div className="space-y-2">
                {finishedEdits
                  .slice((completedPage - 1) * 10, completedPage * 10)
                  .map((edit) => (
                <div key={edit.editId} className="flex flex-col gap-3 border-t py-4 first:border-t-0">
                  <div className="grid gap-3 lg:grid-cols-[1.5fr_1fr_120px_auto] lg:items-center">
                    <div>
                      <p className="text-sm font-medium">{edit.clientName} - {edit.serviceType}</p>
                      <p className="text-[13px] text-muted-foreground">Editor: {edit.editorName}</p>
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        <Input
                          placeholder="Link to the final video"
                          value={finalDraftLinks[edit.editId] ?? edit.currentDraftLink ?? ''}
                          onChange={(e) => setFinalDraftLinks(prev => ({ ...prev, [edit.editId]: e.target.value }))}
                          className="h-8 text-xs min-w-[200px]"
                        />
                        {(finalDraftLinks[edit.editId] || edit.currentDraftLink) && (
                          <Button size="sm" variant="outline" asChild className="shrink-0 h-8">
                            <a href={finalDraftLinks[edit.editId] || edit.currentDraftLink} target="_blank" rel="noreferrer">
                              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                              Link
                            </a>
                          </Button>
                        )}
                      </div>
                    </div>
                    <Badge className="w-fit">{edit.status}</Badge>
                    <div className="flex flex-wrap gap-2 justify-end">
                      <Button size="sm" onClick={() => sendFinalDelivery(edit, 'video')} disabled={deliveringId === edit.editId}>
                        <Mail className="mr-1.5 h-3.5 w-3.5" />
                        {edit.status === 'Completed' ? 'Send video again' : 'Send final video'}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => sendFinalDelivery(edit, 'hard_drive')} disabled={deliveringId === edit.editId}>
                        <HardDrive className="mr-1.5 h-3.5 w-3.5" />
                        Hand over on drive
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
              </div>
              )}
              {finishedEdits.length > 0 &&
                renderPagination(completedPage, setCompletedPage, finishedEdits.length)}
            </div>
          )}
        </CardContent>
      </Card>
    </TabsContent>
  </Tabs>

      <Dialog open={Boolean(assignShoot)} onOpenChange={(open) => !open && setAssignShoot(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Assign editor</DialogTitle>
            <DialogDescription>Send footage to editing and notify the selected editor.</DialogDescription>
          </DialogHeader>
          {assignShoot && (
            <form onSubmit={handleAssignEditor} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="assign-client">Client</Label>
                  <Input id="assign-client" value={assignShoot.clientName} readOnly className="bg-muted" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="service-type">Service</Label>
                  <Input
                    id="service-type"
                    required
                    value={assignForm.serviceType}
                    onChange={(event) => setAssignForm((prev) => ({ ...prev, serviceType: event.target.value }))}
                    placeholder="Podcast / Reel / Long Format"
                  />
                </div>
                <div className="space-y-3 sm:col-span-2">
                  <div>
                    <p className="text-sm font-medium">Deliverables</p>
                    <p className="text-xs text-muted-foreground">
                      Taken from the client’s proposal.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {ASSIGNMENT_DELIVERABLE_FIELDS.map((field) => {
                      const durationKey = 'durationKey' in field ? field.durationKey : null;
                      const requiredQty = Number(normalizeQuantity(assignForm[field.key]));
                      if (requiredQty === 0) return null;
                      const splits = serviceAssignments[field.key] || [{ quantity: requiredQty, editorName: '' }];
                      const currentAssigned = splits.reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);

                      return (
                        <div className="space-y-2" key={field.key}>
                          <div className="flex justify-between items-center">
                            <Label>{field.label} {requiredQty > 0 && <span className="text-muted-foreground font-normal">(Required: {requiredQty})</span>}</Label>
                          </div>
                          
                          {splits.map((split, index) => (
                            <div key={index} className="flex gap-2 items-center">
                              <Input 
                                type="number" 
                                min="1" 
                                max={requiredQty}
                                value={requiredQty === 0 ? 0 : (split.quantity || '')} 
                                onChange={(e) => {
                                  const newSplits = [...splits];
                                  newSplits[index].quantity = Number(e.target.value);
                                  setServiceAssignments(prev => ({ ...prev, [field.key]: newSplits }));
                                  setAssignmentErrors(prev => ({ ...prev, [field.key]: '' }));
                                }}
                                disabled={requiredQty === 0}
                                className="w-16 h-10 text-center px-2" 
                              />
                              <Select 
                                value={split.editorName || ''} 
                                onValueChange={(value) => { 
                                  const newSplits = [...splits];
                                  newSplits[index].editorName = value;
                                  setServiceAssignments(prev => ({ ...prev, [field.key]: newSplits })); 
                                  setAssignmentErrors(prev => ({ ...prev, [field.key]: '' })); 
                                }} 
                                disabled={requiredQty === 0}
                              >
                                <SelectTrigger className="h-10 flex-1"><SelectValue placeholder="Choose editor" /></SelectTrigger>
                                <SelectContent>{editors.map((editor) => <SelectItem key={editor.name} value={editor.name}>{editorDropdownLabel(editorWorkload, editor.name)}</SelectItem>)}</SelectContent>
                              </Select>
                              {splits.length > 1 && (
                                <Button type="button" variant="ghost" size="icon" className="h-10 w-10 text-muted-foreground hover:text-danger shrink-0" onClick={() => {
                                  const newSplits = splits.filter((_, i) => i !== index);
                                  setServiceAssignments(prev => ({ ...prev, [field.key]: newSplits }));
                                }}>
                                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                                </Button>
                              )}
                            </div>
                          ))}
                          
                          {requiredQty > 0 && currentAssigned < requiredQty && (
                            <Button 
                              type="button" 
                              variant="outline" 
                              size="sm" 
                              className="w-full text-xs h-8 border-dashed"
                              onClick={() => {
                                const newSplits = [...splits, { quantity: requiredQty - currentAssigned, editorName: '' }];
                                setServiceAssignments(prev => ({ ...prev, [field.key]: newSplits }));
                              }}
                            >
                              + Add Split (Remaining: {requiredQty - currentAssigned})
                            </Button>
                          )}

                          {durationKey && <p className="text-xs text-muted-foreground">Duration: {assignForm[durationKey] || '-'}</p>}
                          {assignmentErrors[field.key] && <p className="text-xs text-danger">{assignmentErrors[field.key]}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 sm:col-span-2 border border-border rounded-md p-3 bg-muted/30">
                  <Label className="text-xs font-semibold text-muted-foreground">Editor Availability & Workload</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-1.5">
                    {editors.map((editor) => {
                      const workload = workloadForEditor(editorWorkload, editor.name);
                      const total = workload?.totalDeliverables ?? 0;
                      const level = workloadLevel(total);
                      return (
                        <div
                          key={editor.name}
                          className="rounded-md border border-border bg-card p-2 text-left"
                        >
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-medium">{editor.name}</span>
                            <Badge className={cn("text-[11px] px-1 py-0", workloadBadgeClass(level))}>
                              {level}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-1">
                            Projects: {workload?.activeProjects ?? 0}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Deliverables: {total}
                          </p>
                          {workload && total > 0 && (
                            <div className="mt-1 border-t border-border/50 pt-1 text-[11px] text-muted-foreground/80 space-y-0.5">
                              {Number(workload.podcastDraft || 0) > 0 && <div>Pod D: {workload.podcastDraft}</div>}
                              {Number(workload.podcastEdit || 0) > 0 && <div>Pod E: {workload.podcastEdit}</div>}
                              {Number(workload.reelDraft || 0) > 0 && <div>Reel D: {workload.reelDraft}</div>}
                              {Number(workload.reelEdit || 0) > 0 && <div>Reel E: {workload.reelEdit}</div>}
                              {Number(workload.longFormatVideo || 0) > 0 && <div>Long: {workload.longFormatVideo}</div>}
                              {Number(workload.teaserDemo || 0) > 0 && <div>Teas D: {workload.teaserDemo}</div>}
                              {Number(workload.teaser || 0) > 0 && <div>Teas E: {workload.teaser}</div>}
                              {Number(workload.thumbnail || 0) > 0 && <div>Thumb: {workload.thumbnail}</div>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="data-link">Data Link</Label>
                  <Input
                    id="data-link"
                    required
                    value={assignForm.dataLink}
                    onChange={(event) => setAssignForm((prev) => ({ ...prev, dataLink: event.target.value }))}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="manager-comment">Manager Comment</Label>
                  <Textarea
                    id="manager-comment"
                    value={assignForm.managerComment}
                    onChange={(event) => setAssignForm((prev) => ({ ...prev, managerComment: event.target.value }))}
                    placeholder="Add any instructions for the editor..."
                    rows={3}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAssignShoot(null)}>Cancel</Button>
                <Button type="submit" disabled={assigningEditor}>Assign editor</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!feedbackTask} onOpenChange={(open) => !open && setFeedbackTask(null)}>
        <DialogContent className="sm:max-w-[425px]">
          <form onSubmit={submitManagerFeedback}>
            <DialogHeader>
              <DialogTitle>Ask for changes</DialogTitle>
              <DialogDescription>
                The task goes back to the editor with your notes.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="manager-feedback">What needs to change</Label>
                  <Textarea
                    id="manager-feedback"
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    onFocus={(e) => {
                      if (e.target.value === '') setFeedbackText('• ');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const target = e.target as HTMLTextAreaElement;
                        const start = target.selectionStart;
                        const val = target.value;
                        const before = val.substring(0, start);
                        const after = val.substring(target.selectionEnd);
                        
                        if (val.trim() === '') {
                          setFeedbackText('• ');
                        } else {
                          let newText = before + '\n• ' + after;
                          if (!before.startsWith('• ') && before.trim().length > 0 && before.indexOf('\n') === -1) {
                            newText = '• ' + before + '\n• ' + after;
                          }
                          setFeedbackText(newText);
                        }
                      }
                    }}
                    placeholder="• What needs to be changed?"
                    rows={6}
                    required
                  />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFeedbackTask(null)}>Cancel</Button>
              <Button type="submit" disabled={submittingFeedback || !feedbackText.trim()}>Send to editor</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>



      {/* Confirm Marketing Assignment */}
      <Dialog open={!!confirmMarketingAssign} onOpenChange={(open) => !open && setConfirmMarketingAssign(null)}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Assign this task?</DialogTitle>
            <DialogDescription>
              {confirmMarketingAssign?.assigneeName} will get this marketing task.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmMarketingAssign(null)}>Cancel</Button>
            <Button onClick={() => {
              if (confirmMarketingAssign) {
                handleAssignMarketing(confirmMarketingAssign.taskId, confirmMarketingAssign.assigneeName);
                setConfirmMarketingAssign(null);
              }
            }}>
              Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
