import { CrRepo } from './cr-repo';
import { ChangeRequest, Budget, PurchaseAgreement, COMMITTEE_DELTA_THRESHOLD } from './cr.types';
import { CrStatus, CrAction, isTerminal } from './cr.enums';
import { assertTransition } from './cr-state-machine';
import { computeTotals } from './cr-totals';
import { Errors } from '../common/errors';
import { ReqUser, hasPolicy, crReadScope } from '../common/policy';
import { round2 } from '../common/money.util';

type PolicyAction = 'u' | 'a' | 'x';

/**
 * Orchestrates CR actions. The transition + audit helper is provided; the action methods are
 * STUBS for you to implement (see `../../CANDIDATE_BRIEF.md`). Make the workflow correct, safe,
 * and complete.
 */
export class CrService {
	constructor(
		private readonly repo: CrRepo,
		private readonly agreements: Map<string, PurchaseAgreement>,
		private readonly budgets: Map<string, Budget>,
		// Committee membership used when routing large changes to a vote (Task 3).
		private readonly committeeConfig?: { members: string[]; head: string },
	) {}

	/** Load a CR for this user or throw NOT_FOUND. */
	private getOrThrow(user: ReqUser, id: string): ChangeRequest {
		const cr = this.repo.findOne(user, id);
		if (!cr || cr.orgCode !== user.orgCode) throw Errors.notFound(`CR ${id} not found`);
		return cr;
	}

	/** Throw FORBIDDEN unless the user holds a `cr_{action}_{scope}` policy matching this CR. */
	private assertPolicy(user: ReqUser, action: PolicyAction, cr: ChangeRequest): void {
		if (hasPolicy(user, `cr_${action}_o`)) return;
		if (hasPolicy(user, `cr_${action}_w`) && user.workspaceIds.includes(cr.workspaceId)) return;
		if (hasPolicy(user, `cr_${action}_u`) && cr.createdBy === user.id) return;
		throw Errors.forbidden(`Missing cr_${action}_* permission for this change request`);
	}

	/** True if the user's highest read scope covers this CR (org is checked by the repo). */
	private canRead(user: ReqUser, cr: ChangeRequest): boolean {
		const scope = crReadScope(user);
		if (!scope || cr.orgCode !== user.orgCode) return false;
		if (scope === 'o') return true;
		if (scope === 'w') return user.workspaceIds.includes(cr.workspaceId);
		return cr.createdBy === user.id;
	}

	/** Throw unless the CR is in the expected (non-terminal) status for an action. */
	private requireStatus(cr: ChangeRequest, expected: CrStatus, action: string): void {
		if (isTerminal(cr.status)) throw Errors.terminal(`Cannot ${action} a ${cr.status} change request`);
		if (cr.status !== expected) throw Errors.illegalTransition(`Cannot ${action} a ${cr.status} change request`);
	}

	private getAgreement(cr: ChangeRequest): PurchaseAgreement {
		const agreement = this.agreements.get(cr.agreementId);
		if (!agreement) throw Errors.notFound(`Agreement ${cr.agreementId} not found`);
		if (agreement.orgCode !== cr.orgCode) throw Errors.forbidden('Agreement does not belong to this organization');
		return agreement;
	}

	private getCommitteeConfig(): { members: string[]; head: string } {
		const config = this.committeeConfig;
		if (!config || config.members.length === 0 || !config.members.includes(config.head)) {
			throw Errors.validation('Committee is not configured');
		}
		return config;
	}

	private initCommittee(cr: ChangeRequest): void {
		const config = this.getCommitteeConfig();
		cr.committee = { members: [...config.members], head: config.head, votes: [] };
	}

	/**
	 * Resolve a committee vote once the outcome is decided: a strict majority of members must
	 * approve AND the head must confirm. A head rejection (or a majority becoming impossible)
	 * rejects the CR. Runs the two declared resolution transitions so both are audited.
	 */
	private resolveCommitteeIfDecided(cr: ChangeRequest, byUserId: string, at: string): void {
		const committee = cr.committee;
		if (!committee) return;

		const majority = Math.floor(committee.members.length / 2) + 1;
		const approvals = committee.votes.filter((v) => v.decision === 'APPROVE').length;
		const headVote = committee.votes.find((v) => v.userId === committee.head)?.decision;
		const votesRemaining = committee.members.length - committee.votes.length;

		const approved = approvals >= majority && headVote === 'APPROVE';
		const rejected = headVote === 'REJECT' || approvals + votesRemaining < majority;
		if (!approved && !rejected) return;

		committee.resolvedAt = at;
		this.transition(cr, CrStatus.COMMITTEE_DECISION, CrAction.RESOLVE_COMMITTEE, byUserId, at, 'Committee vote resolved');
		if (approved) {
			this.transition(cr, CrStatus.APPROVED, CrAction.RESOLVE_COMMITTEE, byUserId, at, 'Majority approved and head confirmed');
		} else {
			this.transition(cr, CrStatus.REJECTED, CrAction.RESOLVE_COMMITTEE, byUserId, at, 'Committee rejected the change');
		}
	}

	/** Apply a legal transition and append an immutable audit entry. Provided helper. */
	private transition(cr: ChangeRequest, to: CrStatus, action: CrAction, byUserId: string, at: string, note?: string): void {
		assertTransition(cr.status, to);
		cr.status = to;
		cr.audit = [...cr.audit, { action, byUserId, at, note }];
	}

	// ---- Actions to implement -------------------------------------------------------------

	submit(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'u', cr);
		this.transition(cr, CrStatus.SUBMITTED, CrAction.SUBMIT, user.id, at);
		return this.repo.save(cr);
	}

	sendForApproval(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'u', cr);
		this.requireStatus(cr, CrStatus.SUBMITTED, 'send for approval');

		const agreement = this.getAgreement(cr);
		const totals = computeTotals(agreement, cr);
		const isLarge = Math.abs(totals.delta) > COMMITTEE_DELTA_THRESHOLD;

		// Validate everything (including committee availability) before mutating.
		if (isLarge) this.getCommitteeConfig();

		cr.totals = totals;
		this.transition(cr, CrStatus.PENDING_APPROVAL, CrAction.SEND_FOR_APPROVAL, user.id, at);
		if (isLarge) {
			this.initCommittee(cr);
			this.transition(
				cr,
				CrStatus.COMMITTEE_VOTING,
				CrAction.SEND_FOR_APPROVAL,
				user.id,
				at,
				'|delta| exceeds threshold; routed to committee',
			);
		}
		return this.repo.save(cr);
	}

	approve(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'a', cr);
		this.requireStatus(cr, CrStatus.PENDING_APPROVAL, 'approve');
		if (Math.abs(cr.totals.delta) > COMMITTEE_DELTA_THRESHOLD) {
			throw Errors.validation('Large change requests must be resolved by committee vote');
		}
		if (cr.approvals.some((a) => a.userId === user.id && a.action === CrAction.APPROVE)) {
			throw Errors.conflict('User has already approved this change request');
		}

		cr.approvals = [...cr.approvals, { userId: user.id, action: CrAction.APPROVE, at }];
		this.transition(cr, CrStatus.APPROVED, CrAction.APPROVE, user.id, at);
		return this.repo.save(cr);
	}

	castVote(user: ReqUser, id: string, decision: 'APPROVE' | 'REJECT', at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'a', cr);
		this.requireStatus(cr, CrStatus.COMMITTEE_VOTING, 'vote on');

		const committee = cr.committee;
		if (!committee) throw Errors.validation('Change request has no committee');
		if (!committee.members.includes(user.id)) throw Errors.forbidden('Only committee members may vote');
		if (committee.votes.some((v) => v.userId === user.id)) throw Errors.conflict('Committee member has already voted');

		committee.votes = [...committee.votes, { userId: user.id, decision, at }];
		cr.audit = [...cr.audit, { action: CrAction.CAST_VOTE, byUserId: user.id, at, note: decision }];
		this.resolveCommitteeIfDecided(cr, user.id, at);
		return this.repo.save(cr);
	}

	returnToDraft(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'a', cr);
		this.requireStatus(cr, CrStatus.PENDING_APPROVAL, 'return');

		this.transition(cr, CrStatus.RETURNED, CrAction.RETURN, user.id, at, 'Returned for rework');
		this.transition(cr, CrStatus.DRAFT, CrAction.RETURN, user.id, at, 'Reopened for editing');
		cr.approvals = [];
		cr.committee = undefined;
		return this.repo.save(cr);
	}

	reject(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'a', cr);
		this.transition(cr, CrStatus.REJECTED, CrAction.REJECT, user.id, at);
		return this.repo.save(cr);
	}

	apply(user: ReqUser, id: string, at: string): ChangeRequest {
		const cr = this.getOrThrow(user, id);
		this.assertPolicy(user, 'x', cr);
		this.requireStatus(cr, CrStatus.APPROVED, 'apply');

		const agreement = this.getAgreement(cr);
		const budget = this.budgets.get(agreement.budgetId);
		if (!budget) throw Errors.notFound(`Budget ${agreement.budgetId} not found`);
		if (budget.orgCode !== cr.orgCode) throw Errors.forbidden('Budget does not belong to this organization');
		if (budget.currency !== agreement.currency) throw Errors.validation('Budget currency does not match agreement currency');

		const totals = computeTotals(agreement, cr);
		if (totals.delta > 0 && budget.balance < totals.delta) {
			throw Errors.insufficientBudget(`Budget balance ${budget.balance} cannot cover delta ${totals.delta}`);
		}

		// All validations passed; mutate.
		cr.totals = totals;
		if (totals.delta > 0) budget.balance = round2(budget.balance - totals.delta);
		if (cr.draftChanges.lineItems?.length) {
			agreement.lineItems = cr.draftChanges.lineItems.map((li) => ({ ...li }));
			agreement.total = totals.newTotal;
		}
		if (cr.draftChanges.newEndDate) agreement.endDate = cr.draftChanges.newEndDate;

		this.transition(cr, CrStatus.APPLIED, CrAction.APPLY, user.id, at);
		cr.version += 1;
		return this.repo.save(cr);
	}

	/** Read a single CR, enforcing the caller's read policy and scope. */
	get(user: ReqUser, id: string): ChangeRequest {
		if (!crReadScope(user)) throw Errors.forbidden('Missing cr_r_* permission');
		const cr = this.getOrThrow(user, id);
		if (!this.canRead(user, cr)) throw Errors.notFound(`CR ${id} not found`);
		return cr;
	}

	/** List the CRs this user is allowed to see. Honor the user's read scope (u/w/o). */
	list(user: ReqUser): ChangeRequest[] {
		if (!crReadScope(user)) throw Errors.forbidden('Missing cr_r_* permission');
		return this.repo.list(user).filter((cr) => this.canRead(user, cr));
	}

	/** Recompute and persist totals for a CR (used by tests and before routing). Provided. */
	recomputeTotals(user: ReqUser, id: string): ChangeRequest {
		const cr = this.get(user, id);
		const agreement = this.getAgreement(cr);
		cr.totals = computeTotals(agreement, cr);
		return this.repo.save(cr);
	}
}
