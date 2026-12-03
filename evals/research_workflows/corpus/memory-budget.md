# Memory budget worksheet

A 7B model at 32k context holds about 16 GiB of key-value state per sequence in fp16.

On a 12 GB card the weights alone take most of the memory, so long contexts are possible only with smaller batches or a compressed cache. The worksheet lists block count, block size and bytes per token for each configuration we run.
