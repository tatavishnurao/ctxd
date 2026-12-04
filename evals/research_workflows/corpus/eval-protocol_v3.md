---
status: current
---
# Throughput benchmark protocol v3

This protocol replaces v1 for every reference measurement made after 1 November 2026.

## Workload
The reference throughput benchmark uses batch size 32, 2048 prompt tokens and 256 decode tokens, warmed up for 20 iterations. Prompts are drawn from the fixed prompt set in the repository so that every run sees identical text.

## Statistics
Report the median of five runs with clocks locked at 1807 MHz. Discard a run if the GPU temperature exceeds 78 C or if the power limit was hit during the measured window.

## Comparison rules
Numbers are comparable only when they were produced under the same protocol version, the same pinned commit and the same driver. State the protocol version next to every number in a table or a post.
