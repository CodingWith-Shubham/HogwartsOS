import { agreedHours, cameraCount } from './stageDialogShared';

/** The booked options that a price depends on. */
export interface ShootScope {
  totalHours: string;
  camera: string;
  teleprompter: string;
  bts: string;
}

export interface ScopeChange {
  /** What was added, in words, e.g. "Teleprompter" or "0.5 extra hours". */
  labels: string[];
  extraHours: number;
  extraCameras: number;
  extraTeleprompter: number;
}

export function quotedScope(set: any): ShootScope {
  return {
    totalHours: agreedHours(set),
    camera: cameraCount(set?.camera),
    teleprompter: set?.teleprompter || 'No',
    bts: set?.bts || 'No',
  };
}

/** Only additions count: booking less than was quoted never needs a new price. */
export function scopeAdditions(quoted: ShootScope, booked: ShootScope): ScopeChange {
  const more = (now: string, before: string) =>
    Number(before) > 0 ? Math.max(0, Math.round((Number(now || 0) - Number(before)) * 100) / 100) : 0;
  const extraHours = more(booked.totalHours, quoted.totalHours);
  const extraCameras = more(booked.camera, quoted.camera || '1');
  const added = (key: 'teleprompter' | 'bts') => booked[key] === 'Yes' && quoted[key] !== 'Yes';
  return {
    extraHours,
    extraCameras,
    extraTeleprompter: added('teleprompter') ? 1 : 0,
    labels: [
      extraHours > 0 ? `${extraHours} extra ${extraHours === 1 ? 'hour' : 'hours'}` : '',
      extraCameras > 0 ? `${extraCameras} extra ${extraCameras === 1 ? 'camera' : 'cameras'}` : '',
      added('teleprompter') ? 'Teleprompter' : '',
      added('bts') ? 'Behind the scenes' : '',
    ].filter(Boolean),
  };
}
