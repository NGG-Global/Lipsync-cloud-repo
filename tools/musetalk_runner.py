#!/usr/bin/env python3
"""Run MuseTalk's scripts/inference.py, optionally with bfloat16 on CPU.

Usage (cwd must be the MuseTalk directory, which tools/lipsync.py takes care of):
    python tools/musetalk_runner.py [--bf16] <arguments for scripts.inference>

--bf16 runs only the UNet and the VAE decoder (the per-frame generation steps) under
CPU bfloat16 autocast. Face detection, landmarks and face parsing stay in fp32.
On CPUs with AMX / AVX512-BF16 this is about 3x faster, with a mean pixel
difference below 1/255 against fp32.
"""
import functools
import os
import runpy
import sys


def enable_cpu_bf16():
    import torch
    from diffusers import UNet2DConditionModel
    from musetalk.models.vae import VAE

    def autocast(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            with torch.autocast("cpu", dtype=torch.bfloat16):
                return fn(*args, **kwargs)
        return wrapper

    UNet2DConditionModel.forward = autocast(UNet2DConditionModel.forward)
    VAE.decode_latents = autocast(VAE.decode_latents)
    print("[runner] CPU bfloat16 autocast enabled for UNet and VAE decoder")


def main():
    sys.path.insert(0, os.getcwd())  # MuseTalk uses package-relative imports and relative model paths
    argv = sys.argv[1:]
    if "--bf16" in argv:
        argv.remove("--bf16")
        enable_cpu_bf16()
    sys.argv = ["scripts.inference"] + argv
    runpy.run_module("scripts.inference", run_name="__main__", alter_sys=True)


if __name__ == "__main__":
    main()
