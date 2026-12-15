#!/usr/bin/env bash
# One-time setup of the MuseTalk v1.5 lip-sync environment.
# Safe to re-run: finished steps are skipped or verified.
#
#   ./setup.sh            # auto-detects CUDA GPU (nvidia-smi); CPU otherwise
#   ./setup.sh --cpu      # force the CPU build
#   ./setup.sh --skip-weights
set -euo pipefail
cd "$(dirname "$0")"

FORCE_CPU=0; SKIP_WEIGHTS=0
for a in "$@"; do
  case "$a" in
    --cpu) FORCE_CPU=1 ;;
    --skip-weights) SKIP_WEIGHTS=1 ;;
    *) echo "Unknown option: $a"; exit 2 ;;
  esac
done

step() { printf '\n==> %s\n' "$*"; }

step "Checking system tools"
for t in git ffmpeg; do
  command -v "$t" >/dev/null || { echo "Missing '$t'. Install it first (e.g. apt-get install -y $t)."; exit 1; }
done
if ! command -v uv >/dev/null; then
  echo "Installing uv (Python environment manager)"
  python3 -m pip install --user -q uv
  export PATH="$HOME/.local/bin:$PATH"
fi

step "Fetching MuseTalk source (pinned submodule)"
MUSETALK_COMMIT=c7513c27150a86d8c11222a5058940269fd06196
if git rev-parse --git-dir >/dev/null 2>&1 && [ -f .gitmodules ]; then
  git submodule update --init MuseTalk
elif [ ! -d MuseTalk/.git ]; then   # not a git checkout (e.g. the Kaggle bundle): fetch the same pinned commit
  git clone -q https://github.com/TMElyralab/MuseTalk.git MuseTalk
  git -C MuseTalk checkout -q "$MUSETALK_COMMIT"
fi
PATCH=patches/0001-inference-image-input-cleanup.patch
if git -C MuseTalk apply --reverse --check "../$PATCH" 2>/dev/null; then
  echo "Patch already applied: $PATCH"
else
  git -C MuseTalk apply "../$PATCH" && echo "Applied: $PATCH"
fi

step "Creating Python 3.10 environment in .venv"
[ -x .venv/bin/python ] || uv venv .venv --python 3.10
PY=.venv/bin/python
PIP=(uv pip install --python "$PY" -q)

if [ "$FORCE_CPU" = 0 ] && command -v nvidia-smi >/dev/null && nvidia-smi -L >/dev/null 2>&1; then
  TARGET=cu118
  echo "CUDA GPU detected: $(nvidia-smi -L | head -1)"
else
  TARGET=cpu
  echo "No CUDA GPU in use: installing the CPU build"
fi

step "Installing PyTorch 2.0.1 ($TARGET)"
"${PIP[@]}" torch==2.0.1 torchvision==0.15.2 torchaudio==2.0.2 \
  --index-url "https://download.pytorch.org/whl/$TARGET"

step "Installing MuseTalk inference requirements"
# setuptools<70: mmengine still imports pkg_resources, which newer setuptools dropped.
"${PIP[@]}" -r requirements-inference.txt gdown "setuptools<70"

step "Installing OpenMMLab stack (mmengine / mmcv / mmdet / mmpose)"
"${PIP[@]}" mmengine==0.10.7 mmcv==2.0.1 \
  --find-links "https://download.openmmlab.com/mmcv/dist/$TARGET/torch2.0/index.html"
"${PIP[@]}" mmdet==3.1.0
# mmpose 1.1.0 lists 'chumpy' (SMPL body models), whose build is broken and which MuseTalk never uses.
"${PIP[@]}" mmpose==1.1.0 --no-deps
"${PIP[@]}" json_tricks munkres "xtcocotools>=1.12" matplotlib scipy

step "Verifying the environment"
"$PY" - <<'EOF'
import warnings; warnings.filterwarnings("ignore")
import torch, numpy, mmcv, mmdet, mmpose, diffusers, transformers
from mmcv.ops import nms  # compiled ops present
from mmpose.apis import init_model  # noqa: F401
dev = f"CUDA ({torch.cuda.get_device_name(0)})" if torch.cuda.is_available() else "CPU"
print(f"torch {torch.__version__} | numpy {numpy.__version__} | mmcv {mmcv.__version__} | "
      f"mmpose {mmpose.__version__} | diffusers {diffusers.__version__} | device: {dev}")
EOF

if [ "$SKIP_WEIGHTS" = 0 ]; then
  step "Downloading model weights (~4.3 GB on first run)"
  "$PY" tools/download_weights.py
fi

mkdir -p inputs/images inputs/audio outputs
step "Done. Put images in inputs/images and audio in inputs/audio, then run ./lipsync.sh"
