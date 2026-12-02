# CR Workflow UI (Angular)

Minimal Angular 19 UI for Task 6: a change-request **list** (filter by status, scoped by the selected user's org and read scope) and a **detail** view showing totals/delta, draft changes, committee votes, approvals, timeline, and only the actions the selected user is permitted to take.

The app talks to the in-memory backend through the small HTTP adapter in `../src/api-server.ts`.

## Run

From the repository root:

```bash
npm run api          # builds the backend and starts the API on http://localhost:3000
```

In a second terminal:

```bash
cd web
npm ci
npm start            # Angular dev server on http://localhost:4200, proxying /api to :3000
```

## Notes

- Select a seeded user (alice, mona, carl, dina, bob) to change org/read scope and permissions.
- Committee actions appear for committee members of a `COMMITTEE_VOTING` request.
- `src/app/cr-permissions.ts` mirrors the backend guards for UI visibility only; the API remains the source of truth and rejects anything illegal.
- Build with `npm run build` inside `web/`.
