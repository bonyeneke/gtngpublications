# Production deployment

## GoDaddy Node.js Hosting

GoDaddy documents [Node.js 22 and a persistent application process](https://www.godaddy.com/resources/news/godaddy-nodejs-hosting-launch) and [its source and runtime requirements](https://developer.godaddy.com/en/docs/api-users/hosting/app-requirements). The ZIP has a root-level package manifest and startup shim. GoDaddy installs production dependencies before building, so the build tools are intentionally included in `dependencies`. Express binds to the `PORT` GoDaddy assigns and serves both the UI and API.

1. Prepare a reachable MySQL 8.0 or 8.4 InnoDB database. Use separate preview and production databases. For remote MySQL, validate the TLS certificate using the database provider's trust instructions. Restrict connectivity and use separate migration and runtime credentials where possible.
2. From an environment that can reach MySQL, run `npm ci`, `npm run build`, and `npm run db:migrate` with the migration connection. Then run `npm run db:seed` with the bootstrap administrator email, name and a strong password. Set `SEED_DEMO=false` for production. Backup existing data before later migrations. Use the runtime connection for the deployed application.
3. In GoDaddy, select **Host a Node.js App** and connect the GitHub repository or upload the release ZIP. Supply environment values through the GoDaddy secret settings. Set `NODE_ENV=production`, `APP_URL=https://your-publications-host`, `DATABASE_URL`, `INTERNAL_DOMAINS` and `MAIL_MODE=simulate`. Set `TRUST_PROXY_HOPS` only to the verified number of trusted proxy hops. Keep bootstrap passwords out of the hosted environment after seeding. [GoDaddy deployment instructions](https://www.godaddy.com/help/deploy-a-nodejs-app-using-godaddy-hosting-43134)
4. Check the deployed `/health`, sign-in cookie, authenticated downloads and a simulated distribution. Schedule a job, close every browser and verify that the worker still processes the job at the expected time. Restart or redeploy with another simulated job pending and verify that it survives. Check that HTTPS and application URLs use the intended domain.
5. Confirm the database is reachable from the specific GoDaddy application variant, that its runtime can start the Prisma engine and that migrations are present. Verify background uptime across deployments and maintenance. The health endpoint tests database readiness and reports worker configuration. It does not prove the scheduler ran. If the plan fails the background uptime check, disable the in-app worker on the web host and schedule `npm run queue:once` on a trusted persistent machine sharing the same database and attachment storage. This runs a bounded batch per invocation.
6. Before live distribution, confirm SMTP endpoint, outbound port, authenticated sender or authorised relay, TLS hostname, provider quotas, sender-domain authentication, and external unsubscribe access outside the preview sign-in wall. Use a dedicated live mailbox and dedicated authorised test recipients for the first end-to-end delivery test.

**Verification boundary.** The named hosting product documents GitHub and ZIP ingestion, Express support, Node 22, package scripts and a persistent application process. A user-specific GoDaddy account, network rules, managed MySQL reachability, SMTP relay and persistent volume were unavailable for validation. The shipped defaults use simulated delivery and database-backed attachment storage.

## Environment and storage

Use distinct secrets and database credentials for production and preview. Browser sessions use HTTP-only cookies and require HTTPS in production. Set `APP_URL` to the exact browser origin and configure the proxy to serve the app at the origin root. The worker and API share the database. Give the runtime account CRUD access to application tables, including queue and audit tables, and restrict DDL to the migration account.

By default publication files are stored in MySQL. Alternatively set `STORAGE_DIR` to an absolute private, persistent directory outside the static web root. Every app or worker process must have the same storage configuration and be able to read that directory. Back it up with the database. Moving between storage backends requires an asset migration for existing files. Attachments are limited to three PDF, PNG or JPEG files of 2 MiB each and require authentication for HTTP downloads.

## SMTP adapters

`MAIL_MODE=simulate` is the default. It exercises eligibility, scheduling and queue transitions without opening SMTP connections. `MAIL_MODE=live` enables live jobs and requires `NODE_ENV=production`. Simulation jobs retain their original mode permanently. The provider selected in Settings applies to new distributions, so existing jobs retain their original provider. A live job remains queued when the deployment runs in simulation mode.

| Provider | Environment prefix | Configuration |
|---|---|---|
| Standard SMTP | `SMTP` | Verified SMTP endpoint and credentials |
| GoDaddy gateway | `GODADDY` | Account-specific relay or authenticated gateway configuration. Verify access from the Node.js runtime before use |
| Amazon SES SMTP | `SES` | Regional SMTP endpoint and SES SMTP credentials |
| Brevo SMTP | `BREVO` | SMTP relay and SMTP key |
| SendGrid SMTP | `SENDGRID` | SMTP relay and configured API-key credentials |

Each prefix takes `_HOST`, `_PORT`, `_SECURITY`, `_FROM`, `_USER` and `_PASSWORD`. Configure `starttls` or `tls` according to the gateway. STARTTLS is required when selected. Certificate verification remains enabled. Example port 587 for STARTTLS or 465 for implicit TLS applies only if the selected provider documents it. Use the provider instructions and account-specific settings.

## Operations and release source

For GitHub, push the contents of the ZIP to the repository root. A GitHub Actions workflow builds and tests using a disposable MySQL 8.4 service. For ZIP deployment, keep `package.json`, `package-lock.json`, `index.cjs`, TypeScript sources and Prisma at the ZIP root. Exclude secrets, build outputs and dependencies. The supplied ZIP uses this layout.

The worker polls every five seconds while the process runs. It uses MySQL locks and durable leases. SIGTERM or SIGINT stops new worker batches and waits for the active batch before disconnecting. If the process is interrupted after marking a job as submitting, recovery identifies it as uncertain after the lease expires. Monitor queue age, failed jobs, uncertain jobs and restart behaviour after host changes. SMTP acceptance means the relay accepted responsibility for the message. Inbox delivery, bounces, opens and clicks are outside the current reporting scope.
