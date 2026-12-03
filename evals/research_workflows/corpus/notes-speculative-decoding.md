# Speculative decoding notes

A small draft model proposes several tokens and the large model verifies them in one forward pass. Acceptance rate decides the speedup. Drafts trained on the same data as the target accept more often. Memory cost is a second set of weights and a second KV cache for the draft.
