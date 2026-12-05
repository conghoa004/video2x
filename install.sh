#!/usr/bin/env bash
set -euo pipefail

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
git clone --depth 1 https://github.com/conghoa004/video2x.git "$tmp_dir/repo"
cp -a "$tmp_dir/repo/." ./
python3 instal_lib.py
python3 run_web.py