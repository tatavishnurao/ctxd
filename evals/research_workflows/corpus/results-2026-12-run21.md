# Run 21, 2 December 2026

Run 21 under protocol v3 measured 1688 tokens per second against a 1052 tokens per second baseline, a gain of 60 percent.

## Setup
Pinned commit 7be31c2, protocol v3, five runs, median reported. Memory use peaked at 10.8 GiB with the block size set to 16.

## Notes
The gain is larger than run 14 because the larger batch gives the block allocator more reuse. See the erratum for the baseline correction.
