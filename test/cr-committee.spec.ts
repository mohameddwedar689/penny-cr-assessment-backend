import { CrStatus, CrAction } from '../src/change-requests/cr.enums';
import { ChangeRequest, LineItem } from '../src/change-requests/cr.types';
import { Harness, expectBusinessError, makeHarness, required } from './helpers';

const AT = '2026-03-01T00:00:00.000Z';
const AT2 = '2026-03-01T01:00:00.000Z';

const largeItems: LineItem[] = [
	{ sku: 'A', quantity: 18, unitPrice: 500 },
	{ sku: 'B', quantity: 30, unitPrice: 100 },
];

function routeLargeToCommittee(h: Harness): ChangeRequest {
	const draft = h.service.get(h.users.alice, 'CR-DRAFT');
	draft.draftChanges = { lineItems: largeItems };
	h.repo.save(draft);
	h.service.submit(h.users.alice, 'CR-DRAFT', AT);
	return h.service.sendForApproval(h.users.alice, 'CR-DRAFT', AT2);
}

describe('committee voting', () => {
	it('approves only when a majority approves and the head confirms', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);

		const afterCarl = h.service.castVote(h.users.carl, 'CR-DRAFT', 'APPROVE', AT);
		expect(afterCarl.status).toBe(CrStatus.COMMITTEE_VOTING);
		expect(required(afterCarl.committee, 'committee').votes).toHaveLength(1);

		const resolved = h.service.castVote(h.users.dina, 'CR-DRAFT', 'APPROVE', AT2);
		expect(resolved.status).toBe(CrStatus.APPROVED);
		expect(required(resolved.committee, 'committee').votes).toHaveLength(2);
		expect(required(resolved.committee, 'committee').resolvedAt).toBe(AT2);
		expect(resolved.audit.filter((entry) => entry.action === CrAction.RESOLVE_COMMITTEE)).toHaveLength(2);
		expect(resolved.audit.filter((entry) => entry.action === CrAction.CAST_VOTE)).toHaveLength(2);
	});

	it('does not approve on a majority alone without the head', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		// The seeded head is dina; a single member (carl) is not a majority of two anyway.
		const afterCarl = h.service.castVote(h.users.carl, 'CR-DRAFT', 'APPROVE', AT);
		expect(afterCarl.status).toBe(CrStatus.COMMITTEE_VOTING);
	});

	it('does not approve on the head vote alone', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		const afterHead = h.service.castVote(h.users.dina, 'CR-DRAFT', 'APPROVE', AT);
		expect(afterHead.status).toBe(CrStatus.COMMITTEE_VOTING);
	});

	it('lets the head veto an otherwise positive vote', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		h.service.castVote(h.users.carl, 'CR-DRAFT', 'APPROVE', AT);
		const resolved = h.service.castVote(h.users.dina, 'CR-DRAFT', 'REJECT', AT2);

		expect(resolved.status).toBe(CrStatus.REJECTED);
		expect(required(resolved.committee, 'committee').resolvedAt).toBe(AT2);
	});

	it('rejects early once a majority becomes impossible', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		const resolved = h.service.castVote(h.users.carl, 'CR-DRAFT', 'REJECT', AT);

		expect(resolved.status).toBe(CrStatus.REJECTED);
		expect(required(resolved.committee, 'committee').votes).toHaveLength(1);
	});

	it('forbids non-members and users without an approver policy from voting', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		expectBusinessError(() => h.service.castVote(h.users.mona, 'CR-DRAFT', 'APPROVE', AT), 'FORBIDDEN');
		expectBusinessError(() => h.service.castVote(h.users.alice, 'CR-DRAFT', 'APPROVE', AT), 'FORBIDDEN');
	});

	it('forbids a committee member from voting twice', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		h.service.castVote(h.users.carl, 'CR-DRAFT', 'APPROVE', AT);

		expectBusinessError(() => h.service.castVote(h.users.carl, 'CR-DRAFT', 'REJECT', AT2), 'CONFLICT');
		expect(required(h.service.get(h.users.mona, 'CR-DRAFT').committee, 'committee').votes).toHaveLength(1);
	});

	it('forbids voting outside COMMITTEE_VOTING', () => {
		const h = makeHarness();
		expectBusinessError(() => h.service.castVote(h.users.mona, 'CR-PENDING-SMALL', 'APPROVE', AT), 'ILLEGAL_TRANSITION');
	});

	it('applies a committee-approved large CR against the budget', () => {
		const h = makeHarness();
		routeLargeToCommittee(h);
		h.service.castVote(h.users.carl, 'CR-DRAFT', 'APPROVE', AT);
		h.service.castVote(h.users.dina, 'CR-DRAFT', 'APPROVE', AT2);

		const applied = h.service.apply(h.users.mona, 'CR-DRAFT', AT2);

		expect(applied.status).toBe(CrStatus.APPLIED);
		expect(required(h.budgets.get('BUD-1'), 'BUD-1').balance).toBe(6000);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').total).toBe(12000);
		expect(required(h.agreements.get('AGR-1'), 'AGR-1').lineItems[0].quantity).toBe(18);
	});
});
