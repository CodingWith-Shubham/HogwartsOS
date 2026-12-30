import type { Shoot } from '@/lib/sheets/types';

export type AddonStatus = 'pending' | 'price_set' | 'screenshot_received' | 'verified';

export function addonStatus(shoot: Pick<Shoot, 'addonPaymentStatus'>): AddonStatus {
  const status = (shoot.addonPaymentStatus || 'pending').toLowerCase();
  return status === 'price_set' || status === 'screenshot_received' || status === 'verified' ? status : 'pending';
}

/** Waiting on the team: a price to set or a screenshot to check. */
export const addonNeedsAction = (shoot: Pick<Shoot, 'addonPaymentStatus'>) =>
  ['pending', 'screenshot_received'].includes(addonStatus(shoot));

/** Shoots with extras to bill, the ones waiting on the team first. */
export function billableAddons(shoots: Shoot[]): Shoot[] {
  return shoots
    .filter((shoot) => {
      if (!['true', 'yes'].includes(String(shoot.addonHasAddons).toLowerCase())) return false;
      // Nothing to bill on a cancelled shoot, unless the client already paid for the extras.
      return !['cancelled', 'conflict'].includes(shoot.bookingStatus ?? '') || Boolean(shoot.addonScreenshot);
    })
    .sort((a, b) => Number(addonNeedsAction(b)) - Number(addonNeedsAction(a)));
}
