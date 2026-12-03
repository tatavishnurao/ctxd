---
status: active
revision: 4
effective_date: 2026-09-14
owner: northline integration support
---
# Synthetic sample: Northline inbound IDoc posting failures

## Scope

This runbook covers inbound purchase invoice IDocs that reach the system but fail during application posting.
It applies to the nightly supplier feed and to messages resent by the middleware team.

## First checks

- Record the IDoc number, status text, partner and the time of the first failed posting.
- Confirm whether an accounting document already exists for the supplier reference before touching the message.
- Compare the failing partner and message type against the latest change note.

## Master data

Most posting failures on this feed trace to a supplier record that is missing the payment terms for the receiving company code.
Ask the master data owner to correct the record. Do not edit the IDoc segments to work around missing master data.

## Reprocessing

Reprocess only after the master data correction is confirmed and the duplicate check shows no existing accounting document.
Reprocess one message first and verify the posted document before releasing the remaining queue.
Never bulk reprocess a queue that mixes partners or error texts.

## Escalation

Escalate to level two when the same status text returns after a confirmed correction, or when more than twenty messages are waiting at the start of the business day.
Attach the IDoc numbers, the status text, the change note reference and the result of the duplicate check.
The on-call analyst records who approved the reprocessing and when.

## Communication

Tell accounts payable which supplier references are affected, which are still waiting and when the next update will come.
Do not promise that held messages will make the payment run. If the run is at risk, say so early and name the person who is deciding.
Keep the middleware team informed when a message was resent, because a resend can arrive while the original is still in error.

## Evidence to keep

Save the status text before and after the correction, the list of messages released and the list held back.
Note any supplier whose invoice was posted by hand during the incident, with the name of the person who posted it.
These notes are what the next analyst reads if the same status text comes back later in the week.

## Closure

Close the ticket after the posted documents are matched to the supplier references and the queue count returns to zero.
