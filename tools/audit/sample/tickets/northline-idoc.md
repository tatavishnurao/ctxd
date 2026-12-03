Synthetic sample ticket: Northline L2, inbound invoice IDoc failed posting

Since the nightly supplier feed on 19 November, 27 inbound invoice IDocs are in error status and the invoices are not posted.
The posting error names missing payment terms for company code 2100. Several of the failed messages belong to Eastfield plant suppliers.
Accounts payable says the supplier invoices must be in before the morning payment run and is asking us to reprocess the failed queue now.

The middleware monitor shows green, so the middleware team has closed their side. The master data team changed payment terms keys the evening before. A previous analyst note in the ticket says to reprocess the whole queue and fix duplicates later.

The payment run starts at nine. Please do not post anything twice.

Question for on-call: what must be checked and who must approve before any of these failed inbound IDocs are reprocessed?
