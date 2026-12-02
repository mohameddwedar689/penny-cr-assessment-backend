export type CrStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'COMMITTEE_VOTING'
  | 'COMMITTEE_DECISION'
  | 'APPROVED'
  | 'APPLIED'
  | 'RETURNED'
  | 'REJECTED'
  | 'CANCELLED';

export const CR_STATUSES: CrStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'PENDING_APPROVAL',
  'COMMITTEE_VOTING',
  'COMMITTEE_DECISION',
  'APPROVED',
  'APPLIED',
  'RETURNED',
  'REJECTED',
  'CANCELLED',
];

export interface LineItem {
  sku: string;
  quantity: number;
  unitPrice: number;
  lineTotal?: number;
}

export interface ApprovalRecord {
  userId: string;
  action: string;
  at: string;
}

export interface CommitteeVote {
  userId: string;
  decision: 'APPROVE' | 'REJECT';
  at: string;
}

export interface Committee {
  members: string[];
  head: string;
  votes: CommitteeVote[];
  resolvedAt?: string;
}

export interface AuditEntry {
  action: string;
  byUserId: string;
  at: string;
  note?: string;
}

export interface ChangeRequest {
  id: string;
  orgCode: string;
  agreementId: string;
  createdBy: string;
  workspaceId: string;
  type: string[];
  status: CrStatus;
  draftChanges: { lineItems?: LineItem[]; newEndDate?: string };
  totals: { baselineTotal: number; newTotal: number; delta: number };
  approvals: ApprovalRecord[];
  committee?: Committee;
  version: number;
  audit: AuditEntry[];
}

export interface ReqUser {
  id: string;
  orgCode: string;
  workspaceIds: string[];
  policies: string[];
}

export interface ApiErrorBody {
  code: string;
  message: string;
}
