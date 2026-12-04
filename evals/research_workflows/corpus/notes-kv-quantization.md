# KV cache quantization notes

Quantizing the KV cache to 8 bits halves its memory footprint with a small accuracy loss on long-context tasks.

Keys are more sensitive than values, so some schemes keep keys at higher precision. Per-channel scales for keys and per-token scales for values are common. Calibration data should include long prompts, because outliers grow with context length.

Dequantization is fused into the attention kernel so the saved memory is not paid back as extra traffic.
