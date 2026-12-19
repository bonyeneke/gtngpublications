# Administrator guide

## User access

| Role | Capabilities |
|---|---|
| Administrator | Manage accounts, system settings and subscriptions. Create, review other authors' publications, distribute and reconcile |
| Publisher | Create publications, edit own drafts, submit for review, manage contacts, groups and templates |
| Approver | Read publications and approve or reject another author's submitted revision |
| Distributor | Distribute approved publications, control queued campaigns, manage contacts and groups, and read reports |
| Viewer | Read publications, including authenticated attachments, and view delivery and audit reports |

Accounts use local passwords of at least 12 characters. An administrator can set an initial or replacement password. Provide the secret through a secure channel and instruct the user to change it at first sign-in. Users can change their own password. Password and role updates revoke existing sessions for that account. Authentication has an identity provider interface for later Entra integration. Entra account linking and OIDC are not enabled.

## Publication workflow

1. Enter a title, category, subject and email body. Apply a saved template if needed. The template copies its content into the draft.
2. Select Internal Only, the default, or Internal and External. Attach PDFs, PNGs or JPEGs while the draft is editable. For images, choose an attachment, inline display at the end of the email, or both. A reviewer can read or download them after authentication.
3. Submit for review. A separate approver must approve the current revision. A rejection requires a note and can be revised and resubmitted.
4. Select all eligible contacts, or select groups and individuals. Leave the date field empty for immediate queueing or enter a local date and time. The system stores the UTC instant and evaluates eligibility at queue creation and submission. A publication supports one distribution, with one recipient job per normalised email.
5. Use the recipient report for per-address outcomes and CSV export. Pause or cancel to prevent new submissions. A submission already authorised can still finish. Resume a paused distribution through the same controls.

## Contacts and consent

Set `INTERNAL_DOMAINS` to exact recognised staff domains. Classify contacts deliberately. An internal-only recipient must have both the internal classification and a recognised domain. External contacts require explicit documented consent, an active status and no suppression.

CSV imports accept UTF-8 with a header row, quoted commas, and optional BOM. The required headers are `email` and `name`. Optional columns are `organisation`, `active` and `consent`. Use lowercase `true` and `false` booleans. Existing rows are skipped and import does not revive previously suppressed addresses. Contact emails and audience classification are immutable in the UI and API because the queue snapshots the address and type eligibility is managed separately. Deactivate an obsolete address before adding the replacement.

External messages include an unsubscribe link and an SMTP List-Unsubscribe header. A GET shows a confirmation form, and POST records the suppression. An administrator can record renewed consent with a reason. Keep the audit reason concise and avoid unnecessary personal data. Test the link from an unauthenticated browser on the production hostname.

## Queue outcomes

| Outcome | Interpretation |
|---|---|
| Pending | Scheduled, deferred by throttling or awaiting retry |
| Claimed | Worker preparing the recipient job |
| Submitting | Worker passed the final gate and is handing the message to the provider |
| Simulated | Test delivery completed |
| Accepted | Provider acknowledged submission |
| Failed | Permanent refusal, retry limit reached, or provider or attachment preparation failed |
| Skipped | Recipient became ineligible or an operator cancelled the distribution |
| Uncertain | SMTP or process outcome could not establish whether submission happened |

Defaults allow up to 10 attempts per rolling minute, 24 per 30 minutes, 48 per hour and 1,152 per day. Limits count submission attempts, including retry attempts and simulated attempts. The lease recovery path requeues abandoned claims. An abandoned submission is quarantined. Explicit SMTP 4xx responses retry with exponential delay, capped attempts and renewed eligibility checks. Explicit 5xx responses fail without retry. On timeouts, disconnects or process termination around submission, an administrator can consult provider logs with the job ID, which forms the stable Message-ID. Record a provider-confirmed outcome and supporting evidence via **Reconcile**. Reconciliation does not send email. The report distinguishes simulated, accepted, failed and uncertain submissions.
