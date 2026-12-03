---
status: active
version: 1
effective_date: 2026-11-18
---
# Synthetic sample: change note, supplier payment terms cleanup

## What changed

On the evening of 18 November the master data team retired four old payment terms keys for company code 2100.
Supplier records that still pointed at a retired key were to be remapped in the same window.
The remap job finished with a partial result: eleven supplier records were left without payment terms.

## Expected effect

Inbound invoice messages for those suppliers will fail application posting until the record is corrected.
The middleware delivery itself is not affected, so the feed monitor stays green.

## What support should do

Check the supplier on a failed message against the list of eleven records held by the master data team.
Request the correction from the master data owner and wait for confirmation before any reprocessing.

## Rollback

The retired keys will not be restored. Corrections go forward on the supplier record.

## Contact

Questions about the remap job go to the master data team queue, quoting the change date and the company code.
The list of affected records is refreshed each morning until it is empty.
