# Publications 2.0

A Node.js publications management application for staff and external subscribers. Express serves a compiled React interface and a REST API from the same origin. MySQL holds the application data, sessions, recipient queue and, by default, private PDF attachments.

## Quick start

Use Node.js 22.13 or later in the 22 LTS line, or Node.js 24, and a MySQL 8 server. Create an empty database and database user. No separate queue server is required.

1. Copy `.env.example` to `.env`.
2. Fill in `DATABASE_URL` and `BOOTSTRAP_ADMIN_PASSWORD`. URL-encode special characters in the database credentials.
3. Keep `MAIL_MODE=simulate`. For a synthetic workflow, set `SEED_DEMO=true` and provide a distinct `BOOTSTRAP_REVIEWER_PASSWORD`.
4. Run the commands below from the project root.

```sh
npm ci
npm run build
npm run db:migrate
npm run db:seed
npm start
```

Open [the application](http://localhost:3000), [Swagger](http://localhost:3000/docs/) or [the health endpoint](http://localhost:3000/health). Demo mode seeds two internal contacts, one external contact and the reviewer `reviewer@staff.example.test`. Sign in as the bootstrapped administrator, create and submit a publication, approve it with the reviewer account, then return to the administrator account to queue it. Refresh the delivery report after the worker runs.

## Project layout

- `src/modules/` contains authorization, authentication, users, contacts, subscriptions, publications, approval, queue, email providers, groups, templates, reports, settings and audit logic.
- `web/` contains the Vite and React interface, styled with Tailwind and a shadcn/ui Button.
- `prisma/` contains the schema and initial migration. `src/seed.ts` performs idempotent bootstrap.
- `tests/` contains Vitest unit and MySQL integration tests and a Playwright browser test.
- `docs/` contains the deployment guide, administrator guide and development tracker.

## Test

Run `npm test` for unit tests. To include integration tests, create and migrate a dedicated database ending in `_test` and export its URL in `TEST_DATABASE_URL`. Integration tests clear application tables in that database. Use a separate database ending in `_e2e` for Playwright. Migrate it, run the demo seed with the sample domains, export the same bootstrap credentials, then run `npx playwright install chromium` and `npm run test:e2e` with `E2E_DATABASE_URL` pointing to that database. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` if using a system Chromium installation.

- [Production deployment](docs/DEPLOYMENT.md)
- [Administrator guide](docs/ADMINISTRATOR.md)
- [Development tracker](docs/TRACKER.md)
