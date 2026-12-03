# Customer rollout checklist

Work through in order. Do not move to the next phase with an open item.

## Phase 0: agree scope (before any install)
- [ ] Name the incident categories in scope and the ones explicitly out.
- [ ] Agree who owns each source system and who may approve a source being marked superseded.
- [ ] Agree the data that must never be ingested (personal data, credentials, customer-confidential attachments).
- [ ] Write 15-30 real past tickets with the evidence a good resolver would have used. This is the evaluation set.

## Phase 1: shadow mode (2 weeks)
- [ ] One tenant per customer organisation; keys issued and stored by the customer.
- [ ] Ingest runbooks, knowledge articles and closed-incident write-ups with status metadata.
- [ ] Run the evaluation set weekly at 3 budgets (tight, typical, generous). Record coverage and every warning.
- [ ] Resolvers see packets but nothing is sent to customers.

## Phase 2: assisted
- [ ] Gate to start: coverage on the evaluation set agreed with the customer in Phase 0.
- [ ] Every packet shows omitted sources and any `superseded_source_selected` flag to the reviewer.
- [ ] Reviewers can mark a packet wrong in one click; those tickets are added to the evaluation set.

## Phase 3: steady state
- [ ] Weekly review of wrong-packet reports and budget-related warnings.
- [ ] Re-run the evaluation set after every corpus or version change.
- [ ] Quarterly: remove sources no one owns.

## Stop conditions
- Cross-tenant data appears in any packet: stop, rotate keys, investigate.
- Warnings are being dismissed rather than read: pause assisted mode.
