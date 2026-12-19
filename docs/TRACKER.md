# Development tracker

| Scope | State |
|---|---|
| Single Node.js deployment, React UI, API, Prisma migration and bootstrap | Implemented |
| Local authentication, database sessions, CSRF, role enforcement and protected downloads | Implemented |
| Draft, revision, PDF, independent approval, schedule and send workflow | Implemented |
| Two locked-in audience modes, deduplication, suppression, contact CSV, groups and templates | Implemented |
| Durable queue, atomic claims, global rate limits, recovery, retry and uncertain reconciliation | Implemented |
| SMTP, GoDaddy adapter and SMTP configurations for SES, Brevo and SendGrid | Implemented in source. Live accounts and relay connectivity require validation |
| Delivery reporting, CSV, failed-recipient filter and audit trail | Implemented. Inbox delivery and engagement telemetry are outside this release |
| Microsoft Entra ID | Extension point only. Tenant configuration, issuer validation, OIDC callback and account mapping remain future work |
| GoDaddy runtime and packaging | Public compatibility checked. Account-specific deployment, persistence and SMTP egress require verification |
| Import of existing Laravel data | Source dataset and schema were unavailable. CSV contacts can be imported from a normalised export |
| Password recovery | Administrator reset and self-service password change implemented. Emailed setup and reset links are not implemented |
| Attachment formats | PDF, PNG and JPEG, up to three files per publication. Malware scanning is not bundled |
| Simulation and provider selections | Delivery mode and provider are captured per distribution. Changing settings affects new distributions |

Queue guarantees follow a database submission boundary. The worker rechecks current contact eligibility while holding its row lock immediately before marking a job as submitting. An unsubscribe or pause recorded before that transition prevents submission. Once a message enters submission, MySQL cannot undo work at an SMTP server. A process failure around provider handoff can leave an uncertain outcome, which is held for reconciliation. SMTP itself does not offer exactly-once delivery.

The initial release applies independent approval to both audience modes. A saved distribution is a single, immutable send of that reviewed publication. To send substantially revised content, create a fresh draft and put it through review.

## Release verification

- Built the application on Node.js 22.23.5, including from a clean install with development dependencies omitted.
- Applied the migration to fresh MySQL 8.4.13 databases. Ran the bootstrap seed and verified repeated startup preparation.
- Passed 11 Vitest tests, including the MySQL and Express integration suite.
- Passed one Playwright browser test in Chromium, from local sign-in and draft creation through independent approval, queue processing and internal-only delivery reporting.
- Production dependency audit reported zero known vulnerabilities at verification time. The lockfile pins patched transitive dependencies used by the Prisma CLI.
- Live SMTP and a deployed GoDaddy instance remain unverified. No real recipient was contacted.
