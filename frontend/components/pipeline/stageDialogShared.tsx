'use client';

import { useEffect, useState } from 'react';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import type { User } from '@/lib/types';

/**
 * Shared constants + helpers for the lead stage dialogs (Send Proposal,
 * Send Payment Link, Schedule Shoot, Upload Drive Link).
 *
 * These were extracted verbatim from `components/sales/SalesDashboard.tsx` so
 * the exact same modals (and n8n webhook flows) can be reused by both the
 * regular Sales lead pipeline and the Upsell & Cross-Sell pipeline.
 */

export const SCHEDULE_SHOOT_WEBHOOK_URL =
  'https://n8n.hogwartsstudios.com/webhook/schedule-shoot';

/** Same webhook the Shoot dashboard uses for footage drive links. */
export const UPLOAD_DRIVE_LINK_URL =
  'https://n8n.hogwartsstudios.com/webhook/upload-drive-link';

export const FALLBACK_SHOOT_MEMBERS = [
  { name: 'Mayank Saxena', email: 'mayank@hogwartsstudios.com' },
];

/**
 * Studio names available for "Only space" bookings — kept in sync with the
 * Set / Location dropdown in the Schedule Shoot dialog so the sales team picks
 * from the same list and the scheduler sees it pre-filled.
 */
export const STUDIO_NAME_OPTIONS = [
  'Black Money',
  'Dark Realm',
  'Dark Multiverse',
  'Green Amazon',
  'Moroccan',
  'Cyclorama Chroma Screen',
  'Entire Studio',
  'Product Shoot',
  'Outdoor Shoot',
] as const;

export const SERVICE_NOTE_OPTIONS = [
  'Podcast',
  'Solo content shoot',
  'Outdoor shoot',
  'Product',
  'Fashion',
  'Only space',
  'Only editing',
  'Only marketing',
  'Others',
] as const;

/**
 * Stored names keep the "Only" prefix because saved leads, the backend and n8n match
 * on it. People see the short name. Also works on a comma-separated list.
 */
export function serviceLabel(name?: string | null) {
  return (name ?? '').replace(/\bonly[\s-]*(space|editing|marketing)\b/gi, (_, word: string) =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  );
}

/** Reads "1.5", "1.5 hours", "90 min" or "1 hr 30 min" as hours. '' when it is not a duration. */
export function durationInHours(value?: string | number | null): string {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text || text.includes(':')) return '';
  const hours = text.match(/([\d.]+)\s*h/);
  const minutes = text.match(/([\d.]+)\s*m/);
  let total = 0;
  if (hours || minutes) total = Number(hours?.[1] ?? 0) + Number(minutes?.[1] ?? 0) / 60;
  else {
    const plain = parseFloat(text);
    total = plain > 12 ? plain / 60 : plain;
  }
  return Number.isFinite(total) && total > 0 ? String(Math.round(total * 100) / 100) : '';
}

/** The one duration of a proposal set. Older proposals only have studio or record time. */
export function agreedHours(set?: any): string {
  return (
    durationInHours(set?.totalHours ?? set?.total_hours) ||
    durationInHours(set?.studioTime ?? set?.studio_time) ||
    durationInHours(set?.recordTime ?? set?.record_time)
  );
}

export const hoursText = (hours: string) => (hours ? `${hours} ${Number(hours) === 1 ? 'hour' : 'hours'}` : '');

/** First number in "2 cameras", or '' */
export const cameraCount = (value?: string | number | null) => String(value ?? '').match(/\d+/)?.[0] ?? '';

export const DELIVERABLE_FIELDS = [
  { key: 'podcastEdit', payloadKey: 'podcast_edit', label: 'Podcast Edit' },
  { key: 'reelEdit', payloadKey: 'reel_edit', label: 'Reel Edit' },
  { key: 'longFormatVideo', payloadKey: 'long_format_video', label: 'Long Format Video', durationKey: 'longFormatDuration' },
  { key: 'shortFormatVideo', payloadKey: 'short_format_video', label: 'Short Format Video', durationKey: 'shortFormatDuration' },
  { key: 'teaserEdit', payloadKey: 'teaser_edit', label: 'Teaser Edit' },
  { key: 'thumbnailEdit', payloadKey: 'thumbnail_edit', label: 'Thumbnail Edit' },
] as const;

export type ServiceConfig = {
  hasQuantity: boolean;
  quantityLabel?: string;
  fields: readonly string[];
};

export const SERVICE_CONFIGS: Record<string, ServiceConfig> = {
  'Podcast': {
    hasQuantity: true,
    quantityLabel: 'Number of Podcasts',
    fields: ['recordTime', 'studioTime', 'teleprompter', 'bts', 'podcastEdit', 'reelEdit', 'teaserEdit', 'thumbnailEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration', 'camera'],
  },
  'Solo content shoot': {
    hasQuantity: true,
    quantityLabel: 'Number of Solo shoots',
    fields: ['recordTime', 'studioTime', 'teleprompter', 'bts', 'reelEdit', 'teaserEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration', 'camera'],
  },
  'Outdoor shoot': {
    hasQuantity: true,
    quantityLabel: 'Number of Outdoor shoots',
    fields: ['recordTime', 'studioTime', 'teleprompter', 'bts', 'podcastEdit', 'reelEdit', 'teaserEdit', 'thumbnailEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration', 'camera'],
  },
  'Product': {
    hasQuantity: true,
    quantityLabel: 'Number of Product shoots',
    fields: ['recordTime', 'studioTime', 'teleprompter', 'bts', 'podcastEdit', 'reelEdit', 'teaserEdit', 'thumbnailEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration', 'camera'],
  },
  'Fashion': {
    hasQuantity: true,
    quantityLabel: 'Number of Fashion shoots',
    fields: ['recordTime', 'studioTime', 'teleprompter', 'bts', 'podcastEdit', 'reelEdit', 'teaserEdit', 'thumbnailEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration', 'camera'],
  },
  'Only editing': {
    hasQuantity: true,
    quantityLabel: 'Number of Editing Packages',
    fields: ['podcastEdit', 'reelEdit', 'teaserEdit', 'thumbnailEdit', 'longFormatVideo', 'longFormatDuration', 'shortFormatVideo', 'shortFormatDuration'],
  },
  'Only marketing': {
    hasQuantity: false,
    fields: ['months', 'posts', 'socialMediaHandles', 'marketingNotes'],
  },
  'Only space': {
    hasQuantity: true,
    quantityLabel: 'Number of Sessions',
    // shootStartTime, shootEndTime, totalHours, studioName are rendered with
    // custom UI in SendProposalDialog (time pickers + dropdown) and are listed
    // here so the dialog knows they belong to this service.
    fields: ['shootStartTime', 'shootEndTime', 'totalHours', 'studioName'],
  },
  'Others': {
    hasQuantity: false,
    fields: [],
  }
};

/**
 * "Only space" (studio-space rental) detection.
 *
 * Space-only bookings have no shoot crew, camera or time window: the schedule /
 * reschedule dialog hides the shoot start time, end time, camera and hours
 * fields, and the booking is saved directly to the backend WITHOUT calling the
 * n8n schedule-shoot webhook (empty values would crash the workflow). After the
 * footage drive link is uploaded, the shoot skips the manager's "Assign Editor"
 * queue and lands directly in the Completed tab.
 */
export const SPACE_ONLY_SERVICE_REGEX = /only[\s-]*space/i;

export function isSpaceOnlyService(serviceName?: string | null) {
  return SPACE_ONLY_SERVICE_REGEX.test((serviceName ?? '').trim());
}

/**
 * Detects a space-only shoot. Fast path: the serviceName stored on the record.
 * Fallback: space-only bookings are the ONLY shoots stored with a date but no
 * time window — every other shoot always carries start/end times (the backend
 * defaults them even when the client sends none). Editing-only placeholder
 * records also have empty times, but they are flagged isEditingOnly and have
 * no shootDate, so they never match.
 */
export function isSpaceOnlyShoot(
  shoot: {
    serviceName?: string | null;
    shootDate?: string | null;
    shootStartTime?: string | null;
    shootEndTime?: string | null;
    isEditingOnly?: string | boolean;
  } | null | undefined
) {
  if (!shoot) return false;
  if (isSpaceOnlyService(shoot.serviceName)) return true;
  const editingOnly = String(shoot.isEditingOnly ?? '').trim().toLowerCase() === 'true';
  if (editingOnly) return false;
  return Boolean(shoot.shootDate) && !shoot.shootStartTime && !shoot.shootEndTime;
}

const TIME_HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1));
const TIME_MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));
const TIME_PERIODS = ['AM', 'PM'] as const;

type TimePeriod = (typeof TIME_PERIODS)[number];
export type DeliverableKey = (typeof DELIVERABLE_FIELDS)[number]['key'];

export function getAssignedSalespersonName(assignedTo: string, users: User[]) {
  const normalizedAssignee = assignedTo.trim().toLowerCase();
  if (!normalizedAssignee) return assignedTo;

  const salesperson = users.find((user) => {
    if (!['sales', 'manager', 'admin', 'super_admin'].includes(user.role)) return false;
    return (
      user.name.trim().toLowerCase() === normalizedAssignee ||
      user.email.trim().toLowerCase() === normalizedAssignee ||
      user.username.trim().toLowerCase() === normalizedAssignee
    );
  });

  return salesperson?.name ?? assignedTo;
}

export type ProposalFormValues = {
  clientEmail: string;
  cost: string;
  serviceNotes: string[];
  salesNotes: string;
  longFormatDuration: string;
  shortFormatDuration: string;
  camera: string;
  recordTime: string;
  studioTime: string;
  months: string;
  posts: string;
  socialMediaHandles: string;
  marketingNotes: string;
  // Only space fields
  shootStartTime: string;
  shootEndTime: string;
  totalHours: string;
  studioName: string;
} & Record<DeliverableKey, string>;

export const DEFAULT_DELIVERABLES: Record<DeliverableKey, string> = {
  podcastEdit: '',
  reelEdit: '',
  longFormatVideo: '',
  shortFormatVideo: '',
  teaserEdit: '',
  thumbnailEdit: '',
};

function parseTimeParts(value: string) {
  if (!value) return { hour: '', minute: '', period: '' };
  const [rawHour, rawMinute] = value.split(':').map(Number);
  if (Number.isNaN(rawHour) || Number.isNaN(rawMinute)) {
    return { hour: '', minute: '', period: '' };
  }

  const period: TimePeriod = rawHour >= 12 ? 'PM' : 'AM';
  const hour = rawHour % 12 || 12;

  return {
    hour: String(hour),
    minute: String(rawMinute).padStart(2, '0'),
    period,
  };
}

function buildTimeValue(hour: string, minute: string, period: string) {
  if (!hour || !minute || !period) return '';
  let nextHour = Number(hour);
  const nextMinute = Number(minute);

  if (
    Number.isNaN(nextHour) ||
    Number.isNaN(nextMinute) ||
    nextHour < 1 ||
    nextHour > 12 ||
    nextMinute < 0 ||
    nextMinute > 59
  ) {
    return '';
  }

  if (period === 'AM') {
    nextHour = nextHour === 12 ? 0 : nextHour;
  } else {
    nextHour = nextHour === 12 ? 12 : nextHour + 12;
  }

  return `${String(nextHour).padStart(2, '0')}:${String(nextMinute).padStart(2, '0')}`;
}

export function calculateEndTime(start: string, totalHours: string) {
  if (!start || !totalHours) return '';
  const [hour, minute] = start.split(':').map(Number);
  const durationMinutes = Math.round(Number(totalHours) * 60);

  if (
    [hour, minute, durationMinutes].some((value) => Number.isNaN(value)) ||
    hour < 0 || hour > 23 || minute < 0 || minute > 59 || durationMinutes <= 0
  ) {
    return '';
  }

  const endMinutes = (hour * 60 + minute + durationMinutes) % (24 * 60);
  return `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
}

export function TimeOfDaySelect({
  id,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [parts, setParts] = useState(() => parseTimeParts(value));

  useEffect(() => {
    setParts(parseTimeParts(value));
  }, [value]);

  const handlePartChange = (part: 'hour' | 'minute' | 'period', nextValue: string) => {
    const nextParts = { ...parts, [part]: nextValue };
    setParts(nextParts);
    const nextTimeValue = buildTimeValue(nextParts.hour, nextParts.minute, nextParts.period);
    if (nextTimeValue) {
      onChange(nextTimeValue);
    }
  };

  return (
    <div className="grid grid-cols-[1fr_1fr_88px] gap-2">
      <Select value={parts.hour} onValueChange={(nextValue) => handlePartChange('hour', nextValue)} disabled={disabled}>
        <SelectTrigger id={`${id}-hour`} aria-label="Hour">
          <SelectValue placeholder="Hour" />
        </SelectTrigger>
        <SelectContent>
          {TIME_HOURS.map((hour) => (
            <SelectItem key={hour} value={hour}>
              {hour}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={parts.minute}
        onValueChange={(nextValue) => handlePartChange('minute', nextValue)}
        disabled={disabled}
      >
        <SelectTrigger id={`${id}-minute`} aria-label="Min">
          <SelectValue placeholder="Min" />
        </SelectTrigger>
        <SelectContent>
          {TIME_MINUTES.map((minute) => (
            <SelectItem key={minute} value={minute}>
              {minute}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={parts.period}
        onValueChange={(nextValue) => handlePartChange('period', nextValue)}
        disabled={disabled}
      >
        <SelectTrigger id={id} aria-label="AM or PM">
          <SelectValue placeholder="AM/PM" />
        </SelectTrigger>
        <SelectContent>
          {TIME_PERIODS.map((period) => (
            <SelectItem key={period} value={period}>
              {period}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function normalizeQuantity(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return '0';
  return String(Math.floor(parsed));
}

export function totalDeliverables(values: Record<DeliverableKey, string>) {
  return DELIVERABLE_FIELDS.reduce(
    (sum, field) => sum + Number(normalizeQuantity(values[field.key])),
    0
  );
}

export function parseCost(value: string): number {
  const parsed = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}
