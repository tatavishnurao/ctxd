---
status: active
revision: 7
effective_date: 2026-08-20
---
# Synthetic sample: Globex inbound IDoc posting failures

## Scope

This runbook covers inbound supplier invoice IDocs that fail during posting at Globex.
Globex runs an automated duplicate guard in its middleware, so support does not repeat that check by hand.

## Reprocessing

- Reprocess all failed inbound invoice IDocs for one partner as a single batch as soon as the posting error is understood.
- No separate approval is needed for reprocessing during business hours.
- If the batch fails again with the same status text, stop and open a level two ticket.

## Payment terms errors

When the posting error names missing payment terms, apply the Globex default terms to the supplier record and then reprocess.
Report the change to the master data team on the next business day.

## Queue handling

The invoice queue is reviewed at seven in the morning and again at noon.
Messages older than two business days are escalated to the accounts payable lead.

## Closure

Close the ticket when the batch has posted and the queue monitor shows no waiting messages for the partner.
Note the number of messages released and the name of the analyst.
Globex does not require a plant controller approval for any supplier group.
