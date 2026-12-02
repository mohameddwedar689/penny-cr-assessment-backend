import { CrStatus, CrAction } from '../src/change-requests/cr.enums';
import { LineItem } from '../src/change-requests/cr.types';
import { Harness, expectBusinessError, makeHarness, required } from './helpers';

const AT = '2026-02-01T00:00:00.000Z';
const AT2 = '2026-02-01T01:00:00.000Z';

const thresholdItems: LineItem[] = [
	{ sku: 'A', quantity: 12, unitPrice: 500 },
	{ sku: 'B', quantity: 30, unitPrice: 100 },
];
const largeItems: LineItem[] = [
	{ sku: 'A', quantity: 18, unitPrice: 500 },
	{ sku: 'B', quantity: 30, unitPrice: 100 },
];
const negativeItems: LineItem[] = [
	{ sku: 'A', quantity: 9, unitPrice: 500 },
	{ sku: 'B', quantity: 30, unitPrice: 100 },
];

function setDraftItems(h: Harness, id: string, lineItems: LineItem[]): void {
	const cr = h.service.get(h.users.alice, id);
	cr.draftChanges = { lineItems };
	h.repo.save(cr);
}

describe('CR approval flow', () => {
	it('submits a DRAFT CR and audits the transition', () => {
		const h = makeHarness();
		const cr = h.service.submit(h.users.alice, 'CR-DRAFT', AT);

		expect(cr.status).toBe(CrStatus.SUBMITTED);
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.SUBMIT]);
		expect(h.service.get(h.users.alice, 'CR-DRAFT').status).toBe(CrStatus.SUBMITTED);
	});

	it('recomputes totals and routes a small delta to PENDING_APPROVAL', () => {
		const h = makeHarness();
		h.service.submit(h.users.alice, 'CR-DRAFT', AT);
		const cr = h.service.sendForApproval(h.users.alice, 'CR-DRAFT', AT2);

		expect(cr.status).toBe(CrStatus.PENDING_APPROVAL);
		expect(cr.totals).toEqual({ baselineTotal: 8000, newTotal: 8500, delta: 500 });
		expect(cr.committee).toBeUndefined();
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.SUBMIT, CrAction.SEND_FOR_APPROVAL]);
	});

	it('keeps a delta exactly at the threshold with a single approver', () => {
		const h = makeHarness();
		setDraftItems(h, 'CR-DRAFT', thresholdItems);
		h.service.submit(h.users.alice, 'CR-DRAFT', AT);
		const cr = h.service.sendForApproval(h.users.alice, 'CR-DRAFT', AT2);

		expect(cr.totals.delta).toBe(1000);
		expect(cr.status).toBe(CrStatus.PENDING_APPROVAL);
		expect(cr.committee).toBeUndefined();
	});

	it('routes a delta above the threshold to COMMITTEE_VOTING', () => {
		const h = makeHarness();
		setDraftItems(h, 'CR-DRAFT', largeItems);
		h.service.submit(h.users.alice, 'CR-DRAFT', AT);
		const cr = h.service.sendForApproval(h.users.alice, 'CR-DRAFT', AT2);

		expect(cr.status).toBe(CrStatus.COMMITTEE_VOTING);
		expect(cr.committee).toEqual({ members: ['carl', 'dina'], head: 'dina', votes: [] });
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.SUBMIT, CrAction.SEND_FOR_APPROVAL, CrAction.SEND_FOR_APPROVAL]);
	});

	it('requires SUBMITTED before sending for approval', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.sendForApproval(h.users.alice, 'CR-PENDING-SMALL', AT), 'ILLEGAL_TRANSITION');
	});

	it('approves a small CR and records the approver', () => {
		const h = makeHarness();
		const cr = h.service.approve(h.users.mona, 'CR-PENDING-SMALL', AT);

		expect(cr.status).toBe(CrStatus.APPROVED);
		expect(cr.approvals).toEqual([{ userId: 'mona', action: CrAction.APPROVE, at: AT }]);
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.APPROVE]);
	});

	it('forbids approving without an approver policy', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.approve(h.users.alice, 'CR-PENDING-SMALL', AT), 'FORBIDDEN');
	});

	it('refuses to single-approve a large-delta CR stuck in PENDING_APPROVAL', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.approve(h.users.mona, 'CR-PENDING-LARGE', AT), 'VALIDATION');
	});

	it('applies an approved CR, debits the budget and updates the agreement', () => {
		const h = makeHarness();
		h.service.approve(h.users.mona, 'CR-PENDING-SMALL', AT);
		const cr = h.service.apply(h.users.mona, 'CR-PENDING-SMALL', AT2);

		expect(cr.status).toBe(CrStatus.APPLIED);
		expect(cr.version).toBe(2);
		expect(required(h.budgets.get('BUD-1'), 'BUD-1').balance).toBe(9500);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').total).toBe(8500);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').lineItems[0].quantity).toBe(11);
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.APPROVE, CrAction.APPLY]);
	});

	it('rejects apply when the budget cannot cover a positive delta, mutating nothing', () => {
		const h = makeHarness();
		required(h.agreements.get('AGR-1'), 'AGR-1').budgetId = 'BUD-LOW';
		h.service.approve(h.users.mona, 'CR-PENDING-SMALL', AT);

		expectBusinessError(() => h.service.apply(h.users.mona, 'CR-PENDING-SMALL', AT2), 'INSUFFICIENT_BUDGET');

		expect(required(h.budgets.get('BUD-LOW'), 'BUD-LOW').balance).toBe(100);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').total).toBe(8000);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').lineItems[0].quantity).toBe(10);
		expect(h.service.get(h.users.mona, 'CR-PENDING-SMALL').status).toBe(CrStatus.APPROVED);
	});

	it('does not credit the budget for a negative delta', () => {
		const h = makeHarness();
		setDraftItems(h, 'CR-PENDING-SMALL', negativeItems);
		h.service.recomputeTotals(h.users.mona, 'CR-PENDING-SMALL');
		h.service.approve(h.users.mona, 'CR-PENDING-SMALL', AT);
		const cr = h.service.apply(h.users.mona, 'CR-PENDING-SMALL', AT2);

		expect(cr.totals.delta).toBe(-500);
		expect(required(h.budgets.get('BUD-1'), 'BUD-1').balance).toBe(10000);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').total).toBe(7500);
		expect(cr.status).toBe(CrStatus.APPLIED);
	});

	it('returns a pending CR to DRAFT and resets approval progress', () => {
		const h = makeHarness();
		const pending = h.service.get(h.users.mona, 'CR-PENDING-SMALL');
		pending.approvals = [{ userId: 'carl', action: CrAction.APPROVE, at: AT }];
		pending.committee = { members: ['carl', 'dina'], head: 'dina', votes: [{ userId: 'carl', decision: 'APPROVE', at: AT }] };
		h.repo.save(pending);

		const cr = h.service.returnToDraft(h.users.mona, 'CR-PENDING-SMALL', AT2);

		expect(cr.status).toBe(CrStatus.DRAFT);
		expect(cr.approvals).toEqual([]);
		expect(cr.committee).toBeUndefined();
		expect(cr.audit.map((entry) => entry.action)).toEqual([CrAction.RETURN, CrAction.RETURN]);
	});

	it('forbids returning without an approver policy', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.returnToDraft(h.users.alice, 'CR-PENDING-SMALL', AT), 'FORBIDDEN');
	});

	it('rejects a pending CR without touching the budget', () => {
		const h = makeHarness();
		const cr = h.service.reject(h.users.mona, 'CR-PENDING-SMALL', AT);

		expect(cr.status).toBe(CrStatus.REJECTED);
		expect(required(h.budgets.get('BUD-1'), 'BUD-1').balance).toBe(10000);
		expectBusinessError(() => h.service.apply(h.users.mona, 'CR-PENDING-SMALL', AT2), 'TERMINAL_STATE');
	});

	it('keeps terminal CRs immutable', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.submit(h.users.alice, 'CR-APPLIED', AT), 'TERMINAL_STATE');
		expectBusinessError(() => h.service.apply(h.users.mona, 'CR-APPLIED', AT), 'TERMINAL_STATE');
	});
});
