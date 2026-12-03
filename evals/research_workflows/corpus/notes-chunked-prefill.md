# Chunked prefill notes

Chunked prefill splits a long prompt so decode steps of other requests are not stalled behind it.

Each scheduler step mixes a budget of prefill tokens with the running decode requests. A smaller chunk lowers decode latency spikes but adds scheduling overhead and re-reads the cache more often.
