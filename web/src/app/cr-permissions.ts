import { ChangeRequest, CrStatus, ReqUser } from './cr.models';

export const COMMITTEE_DELTA_THRESHOLD = 1000;

export type UiAction =
  | 'submit'
  | 'sendForApproval'
  | 'approve'
  | 'return'
  | 'reject'
  | 'apply'
  | 'voteApprove'
  | 'voteReject';

const TERMINAL: ReadonlySet<CrStatus> = new Set<CrStatus>(['APPLIED', 'REJECTED', 'CANCELLED']);

function hasActionPolicy(user: ReqUser, action: 'u' | 'a' | 'x', cr: ChangeRequest): boolean {
  if (user.policies.includes(`cr_${action}_o`)) return true;
  if (user.policies.includes(`cr_${action}_w`) && user.workspaceIds.includes(cr.workspaceId)) return true;
  if (user.policies.includes(`cr_${action}_u`) && cr.createdBy === user.id) return true;
  return false;
}

/**
 * UI mirror of the backend guards, used only to avoid offering actions the API would reject.
 * The service remains the source of truth; if these drift, the API still refuses the action.
 */
export function allowedActions(user: ReqUser, cr: ChangeRequest): UiAction[] {
  if (cr.orgCode !== user.orgCode || TERMINAL.has(cr.status)) return [];

  const canApprove = hasActionPolicy(user, 'a', cr);
  const actions: UiAction[] = [];

  switch (cr.status) {
    case 'DRAFT':
      if (hasActionPolicy(user, 'u', cr)) actions.push('submit');
      break;
    case 'SUBMITTED':
      if (hasActionPolicy(user, 'u', cr)) actions.push('sendForApproval');
      break;
    case 'PENDING_APPROVAL':
      if (canApprove) {
        if (Math.abs(cr.totals.delta) <= COMMITTEE_DELTA_THRESHOLD) actions.push('approve');
        actions.push('return', 'reject');
      }
      break;
    case 'COMMITTEE_VOTING':
      if (canApprove) {
        const committee = cr.committee;
        const hasVoted = committee?.votes.some((vote) => vote.userId === user.id) ?? false;
        if (committee?.members.includes(user.id) && !hasVoted) actions.push('voteApprove', 'voteReject');
        actions.push('reject');
      }
      break;
    case 'COMMITTEE_DECISION':
    case 'RETURNED':
      if (canApprove) actions.push('reject');
      break;
    case 'APPROVED':
      if (hasActionPolicy(user, 'x', cr)) actions.push('apply');
      break;
  }

  return actions;
}
