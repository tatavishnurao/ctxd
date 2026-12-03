# Erratum for run 21

The baseline in run 21 was measured with a stale CUDA graph captured for a smaller batch. The corrected baseline is 1096 tokens per second, so the corrected gain is 54 percent, not 60 percent.

Do not quote the 1052 figure anywhere. The paged attention number of 1688 tokens per second is unchanged.
