# Paged attention notes

Paged attention stores the KV cache in fixed-size blocks addressed through a per-sequence block table, which removes external fragmentation.

A sequence no longer needs one contiguous region sized for its maximum length. Blocks are allocated as tokens are generated and returned when the sequence ends, so memory that would have been reserved for output that never comes is not wasted.

The cost is an indirection on every attention read and a small amount of bookkeeping. Kernels must gather keys and values across blocks, which is why block size matters: 16 tokens is a common default.
