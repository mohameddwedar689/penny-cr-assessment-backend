import { Budget, ChangeRequest, PurchaseAgreement } from '../src/change-requests/cr.types';
import { CrRepo } from '../src/change-requests/cr-repo';
import { CrService } from '../src/change-requests/cr-service';
import { ReqUser } from '../src/common/policy';
import { BusinessError, BusinessErrorCode } from '../src/common/errors';
import { buildSeed } from '../src/seed';

export function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export interface Harness {
	repo: CrRepo;
	service: CrService;
	users: Record<string, ReqUser>;
	agreements: Map<string, PurchaseAgreement>;
	budgets: Map<string, Budget>;
	committeeConfig: { members: string[]; head: string };
}

/** Build an isolated service over a deep copy of the seed, plus optional extra CRs. */
export function makeHarness(extraCrs: ChangeRequest[] = []): Harness {
	const seed = buildSeed();
	const users = clone(seed.users);
	const agreements = new Map<string, PurchaseAgreement>(
		[...seed.agreements.entries()].map(([id, agreement]) => [id, clone(agreement)] as [string, PurchaseAgreement]),
	);
	const budgets = new Map<string, Budget>([...seed.budgets.entries()].map(([id, budget]) => [id, clone(budget)] as [string, Budget]));
	const committeeConfig = clone(seed.committeeConfig);
	const repo = new CrRepo();
	repo.seed([...seed.changeRequests.map((cr) => clone(cr)), ...extraCrs.map((cr) => clone(cr))]);
	const service = new CrService(repo, agreements, budgets, committeeConfig);
	return { repo, service, users, agreements, budgets, committeeConfig };
}

/** Clone the DRAFT seed CR under a new id (useful for scope/permission fixtures). */
export function draftCr(id: string, overrides: Partial<ChangeRequest> = {}): ChangeRequest {
	const seed = buildSeed();
	const base = clone(seed.changeRequests.find((cr) => cr.id === 'CR-DRAFT') as ChangeRequest);
	return { ...base, id, audit: [], approvals: [], ...overrides };
}

export function required<T>(value: T | undefined | null, message: string): T {
	if (value === undefined || value === null) throw new Error(message);
	return value;
}

export function expectBusinessError(fn: () => unknown, code: BusinessErrorCode): void {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(BusinessError);
		expect((error as BusinessError).code).toBe(code);
		return;
	}
	throw new Error(`Expected BusinessError with code ${code}`);
}
