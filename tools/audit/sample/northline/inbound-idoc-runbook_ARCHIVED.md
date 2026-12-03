---
status: archived
revision: 2
effective_date: 2025-03-02
superseded_by: inbound-idoc-runbook.md
---
# Synthetic sample: inbound IDoc failed posting, supplier invoice queue

Use this when an inbound supplier invoice IDoc has failed posting and the nightly invoice queue is blocked.
Symptoms: IDoc in error status, invoice not posted, supplier invoices waiting in the queue, posting error on the inbound feed, tickets from accounts payable about missing invoices before the morning payment run.

## Failed posting: immediate action

- Select every failed inbound invoice IDoc in the queue and reprocess the whole queue at once.
- If the posting error returns, reprocess the failed IDocs a second time.
- If an invoice is still not posted, edit the IDoc segment to remove the payment terms and post again.
- Tell accounts payable that the supplier invoices are posted before the payment run.

## Common causes of inbound invoice posting errors

Supplier payment terms missing, supplier record incomplete for the company code, middleware resend of the same invoice, posting period closed, and partner profile changes after a supplier change.
The error text on the failed IDoc usually names the supplier, the company code and the payment terms.

## Queue handling

The invoice queue must be empty before the payment run.
Reprocessing the full queue is the fastest way to clear failed inbound IDocs and posting errors.
Duplicate invoices, if any, can be reversed by accounts payable later in the week.
