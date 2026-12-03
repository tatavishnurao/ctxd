# Prefix caching notes

Prefix caching reuses KV blocks across requests that share a token prefix, and a radix tree indexes the shared prefixes.

When a new request arrives the scheduler walks the tree to find the longest cached prefix and skips prefill for those tokens. Chat applications with a long system prompt benefit most because every request begins with the same text.

Eviction is the hard part. Blocks referenced by a running request cannot be evicted, and least recently used leaves are removed first.
