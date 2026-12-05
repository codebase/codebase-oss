import type { Tone } from './AdminOps';

export type PrivacyRow = {
  _id: string;
  requestType: 'export' | 'delete_account';
  status: 'pending_review' | 'completed';
  requestedAt: number;
  completedAt: number | null;
  confirmation: string | null;
  reason: string | null;
  retentionNotice: string;
  hasSnapshot: boolean;
  snapshotBytes: number;
  externalId: string;
  email: string | null;
  ageDays: number;
  slaBreached: boolean;
};

/**
 * Colour an open request by how much of the statutory window is left.
 * Past the deadline is `danger`; the last half of the window is `warning`.
 * Anything fresher is fine, which is deliberately generous — a queue that
 * shouts at day one trains operators to ignore it by day twenty.
 */
export function slaTone(ageDays: number, slaDays: number): Tone {
  if (ageDays > slaDays) return 'danger';
  if (ageDays >= slaDays / 2) return 'warning';
  return 'positive';
}
