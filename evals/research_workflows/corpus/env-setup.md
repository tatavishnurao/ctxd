# Reference environment

Pin commit 7be31c2 and CUDA 12.4 for all reference runs. The driver is 550.54 and the container image is rebuilt from the lock file.

Install steps: create the virtual environment, install the pinned requirements, then run the smoke test before any benchmark. If the smoke test prints a mismatch, rebuild the image rather than patching it.
