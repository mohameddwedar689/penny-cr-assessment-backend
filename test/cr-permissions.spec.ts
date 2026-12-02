import { CrStatus } from '../src/change-requests/cr.enums';
import { ReqUser } from '../src/common/policy';
import { draftCr, expectBusinessError, makeHarness } from './helpers';

const AT = '2026-04-01T00:00:00.000Z';

describe('permissions and org scoping', () => {
	it('cannot read or act on a CR from another org', () => {
		const h = makeHarness();

		expectBusinessError(() => h.service.get(h.users.bob, 'CR-DRAFT'), 'NOT_FOUND');
		expectBusinessError(() => h.service.submit(h.users.bob, 'CR-DRAFT', AT), 'NOT_FOUND');
		expect(h.service.list(h.users.bob).every((cr) => cr.orgCode === 'org-beta')).toBe(true);
	});

	it('forbids reads entirely without a read policy', () => {
		const h = makeHarness();
		const eve: ReqUser = { id: 'eve', orgCode: 'org-alpha', workspaceIds: ['ws-1'], policies: [] };

		expectBusinessError(() => h.service.list(eve), 'FORBIDDEN');
		expectBusinessError(() => h.service.get(eve, 'CR-DRAFT'), 'FORBIDDEN');
	});

	it('honors user read scope (only own CRs)', () => {
		const extra = draftCr('CR-MONA', { createdBy: 'mona' });
		const h = makeHarness([extra]);

		const aliceIds = h.service.list(h.users.alice).map((cr) => cr.id);
		expect(aliceIds).toContain('CR-DRAFT');
		expect(aliceIds).not.toContain('CR-MONA');
		expectBusinessError(() => h.service.get(h.users.alice, 'CR-MONA'), 'NOT_FOUND');

		expect(h.service.list(h.users.mona).map((cr) => cr.id)).toContain('CR-MONA');
		expect(h.service.get(h.users.mona, 'CR-MONA').id).toBe('CR-MONA');
	});

	it('honors workspace read scope', () => {
		const otherWorkspace = draftCr('CR-WS2', { createdBy: 'mona', workspaceId: 'ws-2' });
		const h = makeHarness([otherWorkspace]);
		const wendy: ReqUser = { id: 'wendy', orgCode: 'org-alpha', workspaceIds: ['ws-1'], policies: ['cr_r_w'] };

		const ids = h.service.list(wendy).map((cr) => cr.id);
		expect(ids).toContain('CR-DRAFT');
		expect(ids).not.toContain('CR-WS2');
		expectBusinessError(() => h.service.get(wendy, 'CR-WS2'), 'NOT_FOUND');
	});

	it('lets org read scope see every CR in the org', () => {
		const otherWorkspace = draftCr('CR-WS2', { createdBy: 'mona', workspaceId: 'ws-2' });
		const h = makeHarness([otherWorkspace]);

		const ids = h.service.list(h.users.mona).map((cr) => cr.id);
		expect(ids).toContain('CR-WS2');
		expect(ids).toContain('CR-DRAFT');
	});

	it('honors user update scope (own CRs only)', () => {
		const extra = draftCr('CR-MONA', { createdBy: 'mona' });
		const h = makeHarness([extra]);

		expectBusinessError(() => h.service.submit(h.users.alice, 'CR-MONA', AT), 'FORBIDDEN');
		expect(h.service.submit(h.users.mona, 'CR-MONA', AT).status).toBe(CrStatus.SUBMITTED);
	});

	it('honors workspace update scope', () => {
		const otherWorkspace = draftCr('CR-WS2', { createdBy: 'mona', workspaceId: 'ws-2' });
		const h = makeHarness([otherWorkspace]);
		const walt: ReqUser = { id: 'walt', orgCode: 'org-alpha', workspaceIds: ['ws-1'], policies: ['cr_u_w'] };

		expectBusinessError(() => h.service.submit(walt, 'CR-WS2', AT), 'FORBIDDEN');
		expect(h.service.submit(walt, 'CR-DRAFT', AT).status).toBe(CrStatus.SUBMITTED);
	});
});
