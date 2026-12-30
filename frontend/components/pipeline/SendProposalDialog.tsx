'use client';

import { useEffect, useState, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { authFetch } from '@/lib/auth-fetch';
import {
  SERVICE_NOTE_OPTIONS,
  DELIVERABLE_FIELDS,
  SERVICE_CONFIGS,
  agreedHours,
  cameraCount,
  durationInHours,
  hoursText,
  serviceLabel,
  STUDIO_NAME_OPTIONS,
  TimeOfDaySelect,
  calculateEndTime,
  normalizeQuantity,
  totalDeliverables,
  type ProposalFormValues,
} from './stageDialogShared';

export interface ProposalDialogLead {
  leadId: string;
  name: string;
  phoneNumber: string;
  clientEmail: string;
  servicePitched: string;
  cost: string;
  assignedTo: string;
  deliverableSets?: any[];
}

export interface SendProposalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: ProposalDialogLead | null;
  defaults?: Partial<ProposalFormValues>;
  extraPayload?: Record<string, string>;
  onSuccess?: () => void | Promise<void>;
}

const SET_FIELDS = [
  'podcastEdit',
  'reelEdit',
  'longFormatVideo',
  'shortFormatVideo',
  'teaserEdit',
  'thumbnailEdit',
  'longFormatDuration',
  'shortFormatDuration',
  'camera',
  'teleprompter',
  'bts',
  'recordTime',
  'studioTime',
  // The booking length. Typed for Only space, worked out from studio time for recordings.
  'totalHours',
  'months',
  'posts',
  'socialMediaHandles',
  'marketingNotes',
  'shootStartTime',
  'shootEndTime',
  'studioName',
] as const;

type SetField = (typeof SET_FIELDS)[number];
type DeliverableSet = Record<SetField, string> & { serviceName: string };

type ServiceData = {
  quantity: string;
  sets: DeliverableSet[];
};

const EDITING = 'Only editing';
const EDIT_QUANTITIES = DELIVERABLE_FIELDS.map((f) => f.key);
const EDIT_FIELDS: SetField[] = [...EDIT_QUANTITIES, 'longFormatDuration', 'shortFormatDuration'];

/** Services filmed by the studio. Their editing stays with the recording, so the editor gets it with the footage. */
const isRecording = (service: string) => Boolean(SERVICE_CONFIGS[service]?.fields.includes('camera'));

const hasEdits = (set: any) => EDIT_QUANTITIES.some((key) => Number(normalizeQuantity(set?.[key] || '0')) > 0);

/** Builds a form set from a saved one. Unused quantities show blank rather than 0. */
const toSet = (serviceName: string, saved: any = {}, fallback: any = {}): DeliverableSet => {
  const read = (key: SetField) => {
    const snake = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    const value = String(saved?.[key] ?? saved?.[snake] ?? fallback?.[key] ?? '').trim();
    return value === '0' ? '' : value;
  };
  return {
    ...(Object.fromEntries(SET_FIELDS.map((key) => [key, read(key)])) as Record<SetField, string>),
    camera: cameraCount(read('camera')),
    studioTime: read('studioTime') || hoursText(agreedHours(saved) || agreedHours(fallback)),
    totalHours: agreedHours(saved) || agreedHours(fallback),
    serviceName,
  };
};

/** "1.5" becomes "1.5 hours". Anything else stays as typed. */
const timeText = (value: string) => {
  const text = value.trim();
  return /^[\d.]+$/.test(text) ? hoursText(durationInHours(text)) : text;
};

export function SendProposalDialog({
  open,
  onOpenChange,
  lead,
  defaults,
  extraPayload,
  onSuccess,
}: SendProposalDialogProps) {
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const initializedForRef = useRef<string | null>(null);
  
  const [proposalForm, setProposalForm] = useState({
    clientEmail: '',
    cost: '',
    serviceNotes: [] as string[],
    salesNotes: '',
  });

  const [serviceDeliverables, setServiceDeliverables] = useState<Record<string, ServiceData>>({});

  useEffect(() => {
    if (!open || !lead) {
      initializedForRef.current = null;
      return;
    }
    if (initializedForRef.current === lead.leadId) return;

    const initialServices = defaults?.serviceNotes?.length ? defaults.serviceNotes : (lead.servicePitched || '').split(',').map(s => s.trim());
    const servicesToUse = initialServices.filter(s => SERVICE_NOTE_OPTIONS.includes(s as any));

    const savedSets: any[] = lead.deliverableSets ?? [];
    const nameOf = (set: any) => set.serviceName || set.service_name;
    // Old proposals saved sets without a service name. They belong to the first service.
    const unnamed = savedSets.length > 0 && savedSets.every((set) => !nameOf(set));

    const initialData: Record<string, ServiceData> = {};
    servicesToUse.forEach((service, position) => {
      if (!SERVICE_CONFIGS[service]) return;
      const saved = unnamed ? (position === 0 ? savedSets : []) : savedSets.filter((set) => nameOf(set) === service);
      const sets = (saved.length > 0 ? saved : [{}]).map((set, i) =>
        toSet(service, set, savedSets.length === 0 && position === 0 && i === 0 ? defaults : {})
      );
      initialData[service] = { quantity: String(sets.length), sets };
    });

    // Editing now belongs to the recording it is for, and switches on only with Editing.
    const recording = servicesToUse.find(isRecording);
    const anyEdits = Object.values(initialData).some((data) => data.sets.some(hasEdits));
    if (anyEdits && !servicesToUse.includes(EDITING)) {
      servicesToUse.push(EDITING);
      initialData[EDITING] = { quantity: '1', sets: [toSet(EDITING)] };
    }
    if (recording && initialData[EDITING]) {
      const target = initialData[recording].sets[0];
      initialData[EDITING].sets.forEach((set) =>
        EDIT_FIELDS.forEach((key) => {
          const sum = Number(normalizeQuantity(target[key] || '0')) + Number(normalizeQuantity(set[key] || '0'));
          target[key] = key.endsWith('Duration') ? target[key] || set[key] : sum > 0 ? String(sum) : '';
        })
      );
      initialData[EDITING] = { quantity: '1', sets: [toSet(EDITING)] };
    }

    setProposalForm({
      clientEmail: lead.clientEmail || '',
      cost: lead.cost || '',
      serviceNotes: servicesToUse,
      salesNotes: defaults?.salesNotes ?? '',
    });
    setServiceDeliverables(initialData);
    initializedForRef.current = lead.leadId;
  }, [open, lead, defaults]);

  const handleServiceNotesChange = (checked: boolean, option: string) => {
    setProposalForm(prev => {
      const newNotes = checked 
        ? [...prev.serviceNotes, option] 
        : prev.serviceNotes.filter(s => s !== option);
      
      setServiceDeliverables(prevDelivs => {
        const newDelivs = { ...prevDelivs };
        if (checked && !newDelivs[option]) {
          newDelivs[option] = { quantity: '1', sets: [toSet(option)] };
        } else if (!checked && newDelivs[option]) {
          delete newDelivs[option];
        }
        return newDelivs;
      });

      return { ...prev, serviceNotes: newNotes };
    });
  };

  const updateServiceQuantity = (service: string, qty: string) => {
    setServiceDeliverables(prev => {
      const existing = prev[service];
      if (!existing) return prev;
      
      let count = Math.max(1, Number(normalizeQuantity(qty)));
      const config = SERVICE_CONFIGS[service];
      if (config && !config.hasQuantity) {
        count = 1;
      }
      
      let newSets = [...existing.sets];
      if (newSets.length < count) {
        const extra = Array.from({ length: count - newSets.length }).map(() => toSet(service));
        newSets = [...newSets, ...extra];
      } else {
        newSets = newSets.slice(0, count);
      }
      
      return {
        ...prev,
        [service]: { quantity: qty, sets: newSets }
      };
    });
  };

  const updateServiceSet = (service: string, index: number, field: string, value: string) => {
    setServiceDeliverables(prev => {
      const existing = prev[service];
      if (!existing) return prev;
      const newSets = [...existing.sets];
      newSets[index] = { ...newSets[index], [field]: value };
      return { ...prev, [service]: { ...existing, sets: newSets } };
    });
  };

  const updateServiceSetMulti = (service: string, index: number, fields: Record<string, string>) => {
    setServiceDeliverables(prev => {
      const existing = prev[service];
      if (!existing) return prev;
      const newSets = [...existing.sets];
      newSets[index] = { ...newSets[index], ...fields };
      return { ...prev, [service]: { ...existing, sets: newSets } };
    });
  };

  const editingSelected = proposalForm.serviceNotes.includes(EDITING);
  const recordingSelected = proposalForm.serviceNotes.some(isRecording);

  // What is really being offered: no editing unless Editing is selected, and no
  // separate editing package when it is attached to a recording.
  const flatSets = proposalForm.serviceNotes
    .filter((service) => serviceDeliverables[service] && !(service === EDITING && recordingSelected))
    .flatMap((service) => serviceDeliverables[service].sets)
    .map((set) => {
      const next = { ...set };
      EDIT_FIELDS.forEach((key) => {
        if (!editingSelected) next[key] = '';
        if (EDIT_QUANTITIES.includes(key as any)) next[key] = normalizeQuantity(next[key] || '0');
      });
      if (isRecording(set.serviceName)) {
        const recordTime = timeText(set.recordTime);
        const studioTime = timeText(set.studioTime);
        // Schedule Shoot books this long, so it follows the studio time.
        return { ...next, recordTime, studioTime, totalHours: durationInHours(studioTime) || durationInHours(recordTime) };
      }
      const isSpace = set.serviceName === 'Only space';
      return { ...next, recordTime: '', studioTime: isSpace ? hoursText(set.totalHours) : '', totalHours: isSpace ? set.totalHours : '' };
    });

  const sumOf = (key: SetField) => String(flatSets.reduce((sum, set) => sum + Number(set[key]), 0));
  const aggregatedDeliverables = {
    podcastEdit: sumOf('podcastEdit'),
    reelEdit: sumOf('reelEdit'),
    longFormatVideo: sumOf('longFormatVideo'),
    shortFormatVideo: sumOf('shortFormatVideo'),
    teaserEdit: sumOf('teaserEdit'),
    thumbnailEdit: sumOf('thumbnailEdit'),
    longFormatDuration: flatSets.map(s => s.longFormatDuration).filter(Boolean).join(', '),
    shortFormatDuration: flatSets.map(s => s.shortFormatDuration).filter(Boolean).join(', '),
  };

  const handleSendProposal = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!lead) return;

    if (proposalForm.serviceNotes.length === 0) {
      toast.error('Choose at least one service');
      return;
    }
    // Editing decides whether the footage goes to an editor, so it has to say what to edit.
    if (editingSelected && !flatSets.some(hasEdits)) {
      toast.error('Add at least one edit, or untick Editing');
      return;
    }
    for (const set of flatSets) {
      const record = Number(durationInHours(set.recordTime));
      const studio = Number(durationInHours(set.studioTime));
      if (record > 0 && studio > 0 && studio < record) {
        toast.error(`${serviceLabel(set.serviceName)}: studio time cannot be shorter than record time`);
        return;
      }
      const missing =
        Number(set.longFormatVideo) > 0 && !set.longFormatDuration.trim()
          ? 'long format video'
          : Number(set.shortFormatVideo) > 0 && !set.shortFormatDuration.trim()
            ? 'short format video'
            : '';
      if (missing) {
        toast.error(`${serviceLabel(set.serviceName)}: add how long each ${missing} should be`);
        return;
      }
    }

    const deliverablesPayload = Object.fromEntries(
      DELIVERABLE_FIELDS.map((field) => [
        field.payloadKey,
        normalizeQuantity(aggregatedDeliverables[field.key as keyof typeof aggregatedDeliverables] || '0'),
      ])
    );

    const serviceNotes = proposalForm.serviceNotes.join(', ').trim();
    const salesNotes = proposalForm.salesNotes.trim();

    // Prepare extra payload fields (e.g. from Marketing)
    const extraFields: any = {};
    if (serviceDeliverables['Only marketing']) {
      const mktSet = serviceDeliverables['Only marketing'].sets[0];
      if (mktSet) {
        extraFields.marketing_months = mktSet.months;
        extraFields.marketing_posts = mktSet.posts;
        extraFields.marketing_social_media_handles = mktSet.socialMediaHandles;
        extraFields.marketing_notes = mktSet.marketingNotes;
      }
    }

    setSubmittingProposal(true);
    try {
      const response = await authFetch('/api/send-proposal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: lead.leadId,
          client_name: lead.name,
          client_email: proposalForm.clientEmail,
          client_phone: lead.phoneNumber,
          service_pitched: lead.servicePitched || serviceNotes,
          service_notes: serviceNotes,
          sales_notes: salesNotes,
          ...deliverablesPayload,
          long_format_duration: aggregatedDeliverables.longFormatDuration.trim(),
          short_format_duration: aggregatedDeliverables.shortFormatDuration.trim(),
          cost: proposalForm.cost,
          salesperson_name: lead.assignedTo,
          deliverable_sets: flatSets,
          ...extraFields,
          ...(extraPayload ?? {}),
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to send proposal');
      }

      onOpenChange(false);
      toast.success('Proposal sent successfully!');
      await onSuccess?.();
    } catch (error) {
      toast.error('Failed to send proposal', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSubmittingProposal(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send Proposal</DialogTitle>
          <DialogDescription>
            Send a proposal to {lead?.name ?? 'the client'}
          </DialogDescription>
        </DialogHeader>
        {lead && (
          <form onSubmit={handleSendProposal} className="space-y-4 pb-4">
            <div className="space-y-2">
              <Label htmlFor="client-name">Client Name</Label>
              <Input id="client-name" value={lead.name} readOnly className="bg-muted" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-email">Client Email</Label>
              <Input
                id="client-email"
                type="email"
                required
                value={proposalForm.clientEmail}
                onChange={(e) =>
                  setProposalForm((prev) => ({ ...prev, clientEmail: e.target.value }))
                }
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="service-notes">Services</Label>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className="w-full justify-start text-left font-normal border-input">
                      {proposalForm.serviceNotes.length > 0 
                        ? serviceLabel(proposalForm.serviceNotes.join(', '))
                        : <span className="text-muted-foreground">Select services</span>}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-56" align="start">
                    {SERVICE_NOTE_OPTIONS.map((option) => (
                      <DropdownMenuCheckboxItem
                        key={option}
                        checked={proposalForm.serviceNotes.includes(option)}
                        onCheckedChange={(checked) => handleServiceNotesChange(checked, option)}
                        onSelect={(e) => e.preventDefault()}
                      >
                        {serviceLabel(option)}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="space-y-2">
                <Label htmlFor="sales-notes">Sales Notes</Label>
                <Textarea
                  id="sales-notes"
                  value={proposalForm.salesNotes}
                  onChange={(e) =>
                    setProposalForm((prev) => ({ ...prev, salesNotes: e.target.value }))
                  }
                  placeholder="Add notes for the sales team..."
                  className="min-h-10"
                />
              </div>
            </div>

            <div className="space-y-6">
              {proposalForm.serviceNotes.map(service => {
                const config = SERVICE_CONFIGS[service];
                if (!config) return null;
                const data = serviceDeliverables[service];
                if (!data) return null;
                // With a recording, editing quantities sit under the recording they are for.
                if (service === EDITING && recordingSelected) return null;

                return (
                  <div key={service} className="space-y-4 p-4 border rounded-md relative bg-card">
                    <h3 className="font-semibold text-md text-primary absolute top-0 -mt-3 left-4 bg-background px-2">
                      {serviceLabel(service)} details
                    </h3>
                    
                    {config.hasQuantity && (
                      <div className="space-y-2 border-b pb-4 pt-2">
                        <Label htmlFor={`qty-${service}`} className="text-sm font-semibold text-primary">
                          {config.quantityLabel || `Number of ${service}s`}
                        </Label>
                        <Input
                          id={`qty-${service}`}
                          type="number"
                          min="0"
                          step="1"
                          value={data.quantity}
                          onChange={(e) => updateServiceQuantity(service, e.target.value)}
                          className="max-w-[200px]"
                        />
                      </div>
                    )}

                    {data.sets.map((set, index) => (
                      <div key={index} className="space-y-4 p-4 border rounded-md bg-muted/20 relative mt-4">
                        <h4 className="font-semibold text-sm text-muted-foreground absolute top-0 -mt-2.5 left-4 bg-background px-1">
                          {data.sets.length > 1 ? `${serviceLabel(service)} ${index + 1}` : 'What is included'}
                        </h4>
                        
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2">
                          
                          {/* Render Dynamic Deliverable Fields */}
                          {DELIVERABLE_FIELDS.filter(f => editingSelected && config.fields.includes(f.key)).map((field) => {
                            const durationKey = 'durationKey' in field ? field.durationKey as keyof DeliverableSet : null;
                            if (durationKey && config.fields.includes(durationKey)) {
                              const videoQty = Number(set[field.key as keyof DeliverableSet] || 0);
                              return (
                                <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2" key={field.key}>
                                  <div className="space-y-2">
                                    <Label htmlFor={`${field.key}-${service}-${index}`}>{field.label}</Label>
                                    <Input
                                      id={`${field.key}-${service}-${index}`}
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={set[field.key as keyof DeliverableSet] ?? ''}
                                      onChange={(e) => updateServiceSet(service, index, field.key, e.target.value)}
                                      placeholder="0"
                                    />
                                  </div>
                                  {videoQty > 0 && (
                                    <div className="space-y-2">
                                      <Label htmlFor={`${durationKey}-${service}-${index}`}>Duration</Label>
                                      <Input
                                        id={`${durationKey}-${service}-${index}`}
                                        value={set[durationKey as keyof DeliverableSet] || ''}
                                        onChange={(e) => updateServiceSet(service, index, durationKey, e.target.value)}
                                        placeholder="e.g. 60 min"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            }
                            return (
                              <div className="space-y-2" key={field.key}>
                                <Label htmlFor={`${field.key}-${service}-${index}`}>{field.label}</Label>
                                <Input
                                  id={`${field.key}-${service}-${index}`}
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={set[field.key as keyof DeliverableSet] ?? ''}
                                  onChange={(e) => updateServiceSet(service, index, field.key, e.target.value)}
                                  placeholder="0"
                                />
                              </div>
                            );
                          })}

                          {/* Extra Fields based on config */}
                          {config.fields.includes('months') && (
                            <div className="space-y-2">
                              <Label htmlFor={`months-${service}-${index}`}>Months</Label>
                              <Input
                                id={`months-${service}-${index}`}
                                type="number"
                                min="0"
                                value={set.months || ''}
                                onChange={(e) => updateServiceSet(service, index, 'months', e.target.value)}
                                placeholder="e.g. 3"
                              />
                            </div>
                          )}
                          {config.fields.includes('posts') && (
                            <div className="space-y-2">
                              <Label htmlFor={`posts-${service}-${index}`}>Number of Posts</Label>
                              <Input
                                id={`posts-${service}-${index}`}
                                type="number"
                                min="0"
                                value={set.posts || ''}
                                onChange={(e) => updateServiceSet(service, index, 'posts', e.target.value)}
                                placeholder="e.g. 12"
                              />
                            </div>
                          )}
                          {config.fields.includes('socialMediaHandles') && (
                            <div className="space-y-2 sm:col-span-2">
                              <Label htmlFor={`social-${service}-${index}`}>Social Media Handles (e.g. fb, insta, youtube)</Label>
                              <Input
                                id={`social-${service}-${index}`}
                                value={set.socialMediaHandles || ''}
                                onChange={(e) => updateServiceSet(service, index, 'socialMediaHandles', e.target.value)}
                                placeholder="e.g. FB, Insta, YT"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-1 gap-3 empty:hidden sm:col-span-2 sm:grid-cols-2">
                            {isRecording(service) && (
                              <>
                                {([['recordTime', 'Record Time', 'e.g. 2 hours'], ['studioTime', service === 'Outdoor shoot' || service === 'Fashion' ? 'Total Time' : 'Studio Time', 'e.g. 3 hours']] as const).map(([key, label, example]) => (
                                  <div className="space-y-2" key={key}>
                                    <Label htmlFor={`${key}-${service}-${index}`}>{label}</Label>
                                    <Input
                                      id={`${key}-${service}-${index}`}
                                      value={set[key]}
                                      onChange={(e) => updateServiceSet(service, index, key, e.target.value)}
                                      placeholder={example}
                                    />
                                  </div>
                                ))}
                                <div className="space-y-2">
                                  <Label htmlFor={`camera-${service}-${index}`}>Cameras</Label>
                                  <Input
                                    id={`camera-${service}-${index}`}
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={set.camera}
                                    onChange={(e) => updateServiceSet(service, index, 'camera', e.target.value)}
                                    placeholder="1"
                                  />
                                </div>
                                {([['teleprompter', 'Teleprompter'], ['bts', 'Behind the scenes']] as const).map(([key, label]) => (
                                  <div className="space-y-2" key={key}>
                                    <Label htmlFor={`${key}-${service}-${index}`}>{label}</Label>
                                    <Select value={set[key] || 'No'} onValueChange={(value) => updateServiceSet(service, index, key, value)}>
                                      <SelectTrigger id={`${key}-${service}-${index}`}><SelectValue /></SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="No">No</SelectItem>
                                        <SelectItem value="Yes">Yes</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                ))}
                              </>
                            )}
                          </div>

                          {/* ── Only space: time window + studio name ─────── */}
                          {service === 'Only space' && (
                            <div className="space-y-3 pt-3 border-t mt-2">
                              {/* Row 1: Start Time — full width so the 3-part picker has room */}
                              <div className="space-y-2">
                                <Label htmlFor={`space-start-${service}-${index}`}>Shoot Start Time</Label>
                                <TimeOfDaySelect
                                  id={`space-start-${service}-${index}`}
                                  value={set.shootStartTime || ''}
                                  onChange={(value) => {
                                    const newEndTime = calculateEndTime(value, set.totalHours || '');
                                    updateServiceSetMulti(service, index, {
                                      shootStartTime: value,
                                      ...(newEndTime ? { shootEndTime: newEndTime } : {}),
                                    });
                                  }}
                                />
                              </div>

                              {/* Row 2: Total Hours + Studio Name side by side */}
                              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <div className="space-y-2">
                                  <Label htmlFor={`space-hours-${service}-${index}`}>Total Hours</Label>
                                  <Input
                                    id={`space-hours-${service}-${index}`}
                                    type="number"
                                    min="0.25"
                                    step="0.25"
                                    disabled={!set.shootStartTime}
                                    value={set.totalHours || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const newEndTime = calculateEndTime(set.shootStartTime || '', val);
                                      updateServiceSetMulti(service, index, {
                                        totalHours: val,
                                        ...(newEndTime ? { shootEndTime: newEndTime } : {}),
                                      });
                                    }}
                                    placeholder={set.shootStartTime ? 'e.g. 3' : 'Select start time first'}
                                  />
                                  <p className="text-xs text-muted-foreground">End time is calculated automatically.</p>
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor={`space-studio-${service}-${index}`}>Studio Name</Label>
                                  <Select
                                    value={set.studioName || ''}
                                    onValueChange={(value) => updateServiceSet(service, index, 'studioName', value)}
                                  >
                                    <SelectTrigger id={`space-studio-${service}-${index}`}>
                                      <SelectValue placeholder="Select studio" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {STUDIO_NAME_OPTIONS.map((name) => (
                                        <SelectItem key={name} value={name}>{name}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>

                              {/* Row 3: End Time — full width, read-only, auto-calculated */}
                              <div className="space-y-2">
                                <Label htmlFor={`space-end-${service}-${index}`}>Shoot End Time <span className="text-xs text-muted-foreground">(auto-calculated)</span></Label>
                                <TimeOfDaySelect
                                  id={`space-end-${service}-${index}`}
                                  value={set.shootEndTime || ''}
                                  onChange={() => undefined}
                                  disabled
                                />
                              </div>
                            </div>
                          )}


                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>

            {recordingSelected && !editingSelected && (
              <p className="text-sm text-muted-foreground">Recording only. Select Editing as well to add edits.</p>
            )}

            {proposalForm.serviceNotes.length === 0 && (
               <div className="p-4 border rounded-md text-center text-muted-foreground bg-muted/20">
                 Choose one or more services above to fill in the details.
               </div>
            )}

            <p className="text-sm font-medium pt-2">
              Edits included: {totalDeliverables(aggregatedDeliverables as any)}
            </p>
            <div className="space-y-2">
              <Label htmlFor="cost">Cost in ₹</Label>
              <Input
                id="cost"
                type="number"
                min="0"
                step="0.01"
                required
                value={proposalForm.cost}
                onChange={(e) =>
                  setProposalForm((prev) => ({ ...prev, cost: e.target.value }))
                }
              />
            </div>
            <DialogFooter className="pt-4">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingProposal}>
                <Send className="mr-1.5 h-4 w-4" />
                Send Proposal
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
