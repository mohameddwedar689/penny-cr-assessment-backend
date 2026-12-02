import { computeTotals } from '../src/change-requests/cr-totals';
import { lineTotal, round2, sumMoney } from '../src/common/money.util';
import { PurchaseAgreement } from '../src/change-requests/cr.types';

const agreement: PurchaseAgreement = {
	id: 'AGR-1',
	orgCode: 'org-alpha',
	vendorOrgCode: 'vendor-x',
	currency: 'USD',
	status: 'ACTIVE',
	budgetId: 'BUD-1',
	endDate: '2026-12-31',
	lineItems: [{ sku: 'A', quantity: 1, unitPrice: 100 }],
	total: 100,
};

describe('money helpers', () => {
	it('rounds to the nearest cent (not truncating), including negatives', () => {
		expect(round2(20.007)).toBe(20.01);
		expect(round2(20.004)).toBe(20);
		expect(round2(-20.007)).toBe(-20.01);
		expect(round2(-20.004)).toBe(-20);
	});

	it('sums without floating-point drift', () => {
		expect(sumMoney([0.1, 0.2])).toBe(0.3);
	});

	it('rounds a fractional line total', () => {
		expect(lineTotal(3, 6.669)).toBe(20.01);
	});

	it('computes baseline, new total and delta consistently to 2dp', () => {
		const totals = computeTotals(agreement, {
			draftChanges: { lineItems: [{ sku: 'A', quantity: 3, unitPrice: 6.669 }] },
		});
		expect(totals.baselineTotal).toBe(100);
		expect(totals.newTotal).toBe(20.01);
		expect(totals.delta).toBe(-79.99);
	});
});
