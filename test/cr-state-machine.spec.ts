import { assertTransition, canTransition, LEGAL_TRANSITIONS } from '../src/change-requests/cr-state-machine';
import { CrStatus } from '../src/change-requests/cr.enums';
import { BusinessError } from '../src/common/errors';
import { expectBusinessError } from './helpers';

const legalEdges: Array<[CrStatus, CrStatus]> = [
	[CrStatus.DRAFT, CrStatus.SUBMITTED],
	[CrStatus.DRAFT, CrStatus.CANCELLED],
	[CrStatus.SUBMITTED, CrStatus.PENDING_APPROVAL],
	[CrStatus.SUBMITTED, CrStatus.CANCELLED],
	[CrStatus.PENDING_APPROVAL, CrStatus.APPROVED],
	[CrStatus.PENDING_APPROVAL, CrStatus.COMMITTEE_VOTING],
	[CrStatus.PENDING_APPROVAL, CrStatus.RETURNED],
	[CrStatus.PENDING_APPROVAL, CrStatus.REJECTED],
	[CrStatus.PENDING_APPROVAL, CrStatus.CANCELLED],
	[CrStatus.COMMITTEE_VOTING, CrStatus.COMMITTEE_DECISION],
	[CrStatus.COMMITTEE_VOTING, CrStatus.REJECTED],
	[CrStatus.COMMITTEE_VOTING, CrStatus.CANCELLED],
	[CrStatus.COMMITTEE_DECISION, CrStatus.APPROVED],
	[CrStatus.COMMITTEE_DECISION, CrStatus.REJECTED],
	[CrStatus.APPROVED, CrStatus.APPLIED],
	[CrStatus.RETURNED, CrStatus.DRAFT],
	[CrStatus.RETURNED, CrStatus.REJECTED],
	[CrStatus.RETURNED, CrStatus.CANCELLED],
];

const illegalEdges: Array<[CrStatus, CrStatus]> = [
	[CrStatus.DRAFT, CrStatus.APPROVED],
	[CrStatus.DRAFT, CrStatus.APPLIED],
	[CrStatus.SUBMITTED, CrStatus.APPROVED],
	[CrStatus.SUBMITTED, CrStatus.COMMITTEE_VOTING],
	[CrStatus.PENDING_APPROVAL, CrStatus.APPLIED],
	[CrStatus.COMMITTEE_VOTING, CrStatus.APPROVED],
	[CrStatus.COMMITTEE_DECISION, CrStatus.APPLIED],
	[CrStatus.APPROVED, CrStatus.REJECTED],
	[CrStatus.APPROVED, CrStatus.CANCELLED],
	[CrStatus.RETURNED, CrStatus.APPROVED],
];

const terminalSources: Array<[CrStatus, CrStatus]> = [
	[CrStatus.APPLIED, CrStatus.APPROVED],
	[CrStatus.REJECTED, CrStatus.DRAFT],
	[CrStatus.CANCELLED, CrStatus.SUBMITTED],
];

describe('CR state machine', () => {
	it('declares exactly the expected legal edges', () => {
		const declared = Object.entries(LEGAL_TRANSITIONS).flatMap(([from, targets]) => (targets ?? []).map((to) => `${from}->${to}`));
		const expected = legalEdges.map(([from, to]) => `${from}->${to}`);
		expect(declared.sort()).toEqual(expected.sort());
	});

	it.each(legalEdges)('allows %s -> %s', (from, to) => {
		expect(canTransition(from, to)).toBe(true);
		expect(() => assertTransition(from, to)).not.toThrow();
	});

	it.each(illegalEdges)('rejects %s -> %s', (from, to) => {
		expect(canTransition(from, to)).toBe(false);
		expectBusinessError(() => assertTransition(from, to), 'ILLEGAL_TRANSITION');
	});

	it.each(terminalSources)('keeps terminal %s immutable (-> %s)', (from, to) => {
		expectBusinessError(() => assertTransition(from, to), 'TERMINAL_STATE');
	});

	it('throws a tagged BusinessError for illegal edges', () => {
		try {
			assertTransition(CrStatus.DRAFT, CrStatus.APPROVED);
		} catch (error) {
			expect(error).toBeInstanceOf(BusinessError);
			expect((error as BusinessError).isBusinessError).toBe(true);
		}
	});
});
