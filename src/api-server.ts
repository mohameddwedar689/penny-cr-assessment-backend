import http from 'http';
import { URL } from 'url';
import { buildSeed } from './seed';
import { CrRepo } from './change-requests/cr-repo';
import { CrService } from './change-requests/cr-service';
import { Budget, ChangeRequest, PurchaseAgreement } from './change-requests/cr.types';
import { BusinessError, BusinessErrorCode, Errors } from './common/errors';
import { ReqUser } from './common/policy';

/**
 * Tiny development HTTP adapter for the in-memory CR service, used by the Angular UI in `web/`.
 * It is not part of the assessed domain layer: the service still enforces every rule, and this
 * file only maps HTTP requests onto it. Run with `npm run api` (builds first).
 */

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const seed = buildSeed();
const users = clone(seed.users);
const agreements = new Map<string, PurchaseAgreement>(
	[...seed.agreements.entries()].map(([id, agreement]) => [id, clone(agreement)] as [string, PurchaseAgreement]),
);
const budgets = new Map<string, Budget>([...seed.budgets.entries()].map(([id, budget]) => [id, clone(budget)] as [string, Budget]));
const repo = new CrRepo();
repo.seed(seed.changeRequests.map((cr) => clone(cr)));
const service = new CrService(repo, agreements, budgets, clone(seed.committeeConfig));

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type',
};

const STATUS_BY_CODE: Record<BusinessErrorCode, number> = {
	FORBIDDEN: 403,
	NOT_FOUND: 404,
	ILLEGAL_TRANSITION: 409,
	TERMINAL_STATE: 409,
	INSUFFICIENT_BUDGET: 422,
	VALIDATION: 400,
	CONFLICT: 409,
};

function send(res: http.ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
	res.end(JSON.stringify(body));
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		let raw = '';
		req.on('data', (chunk: Buffer) => {
			raw += chunk.toString();
		});
		req.on('end', () => {
			if (!raw) return resolve({});
			try {
				resolve(JSON.parse(raw) as Record<string, unknown>);
			} catch {
				reject(Errors.validation('Invalid JSON body'));
			}
		});
		req.on('error', reject);
	});
}

function userFrom(url: URL): ReqUser | undefined {
	const id = url.searchParams.get('user');
	return id ? users[id] : undefined;
}

function runAction(user: ReqUser, id: string, action: string, body: Record<string, unknown>): ChangeRequest {
	const at = new Date().toISOString();
	switch (action) {
		case 'submit':
			return service.submit(user, id, at);
		case 'send-for-approval':
			return service.sendForApproval(user, id, at);
		case 'approve':
			return service.approve(user, id, at);
		case 'return':
			return service.returnToDraft(user, id, at);
		case 'reject':
			return service.reject(user, id, at);
		case 'apply':
			return service.apply(user, id, at);
		case 'vote': {
			const decision = body.decision;
			if (decision !== 'APPROVE' && decision !== 'REJECT') {
				throw Errors.validation('decision must be APPROVE or REJECT');
			}
			return service.castVote(user, id, decision, at);
		}
		default:
			throw Errors.notFound(`Unknown action ${action}`);
	}
}

const server = http.createServer(async (req, res) => {
	if (req.method === 'OPTIONS') {
		res.writeHead(204, CORS_HEADERS);
		res.end();
		return;
	}

	const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
	const parts = url.pathname.split('/').filter(Boolean);

	try {
		if (req.method === 'GET' && parts.join('/') === 'api/users') {
			return send(res, 200, Object.values(users));
		}
		if (req.method === 'GET' && parts.join('/') === 'api/health') {
			return send(res, 200, { ok: true });
		}
		if (parts[0] !== 'api' || parts[1] !== 'change-requests') {
			return send(res, 404, { code: 'NOT_FOUND', message: 'Not found' });
		}

		const user = userFrom(url);
		if (!user) return send(res, 404, { code: 'NOT_FOUND', message: 'Unknown user' });

		if (req.method === 'GET' && parts.length === 2) {
			let crs = service.list(user);
			const status = url.searchParams.get('status');
			if (status) crs = crs.filter((cr) => cr.status === status);
			return send(res, 200, crs);
		}
		if (req.method === 'GET' && parts.length === 3) {
			return send(res, 200, service.get(user, parts[2]));
		}
		if (req.method === 'POST' && parts.length === 5 && parts[3] === 'actions') {
			const body = await readJson(req);
			return send(res, 200, runAction(user, parts[2], parts[4], body));
		}
		return send(res, 404, { code: 'NOT_FOUND', message: 'Not found' });
	} catch (error) {
		if (error instanceof BusinessError) {
			return send(res, STATUS_BY_CODE[error.code] ?? 400, { code: error.code, message: error.message });
		}
		return send(res, 500, { code: 'INTERNAL', message: 'Unexpected server error' });
	}
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
	// eslint-disable-next-line no-console
	console.log(`CR API listening on http://localhost:${port}`);
});
