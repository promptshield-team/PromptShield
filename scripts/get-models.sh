#!/bin/sh
# Downloads the two ONNX models once, into models/ (not in git). The app itself never
# downloads anything: it only reads this folder.
#   EmbeddingGemma 300M (about 220 MB, Gemma licence terms: https://ai.google.dev/gemma/terms)
#   OpenAI Privacy Filter (about 950 MB, Apache 2.0)
set -eu
cd "$(dirname "$0")/.."

get() {
  repo=$1; shift
  for file in "$@"; do
    target="models/$repo/$file"
    [ -s "$target" ] && { echo "have $target"; continue; }
    mkdir -p "$(dirname "$target")"
    echo "get  $target"
    curl -fL --retry 3 -sS -C - -o "$target.part" "https://huggingface.co/$repo/resolve/main/$file"
    mv "$target.part" "$target"
  done
}

get onnx-community/embeddinggemma-300m-ONNX config.json tokenizer.json tokenizer_config.json \
  special_tokens_map.json added_tokens.json onnx/model_q4.onnx onnx/model_q4.onnx_data &
get openai/privacy-filter config.json tokenizer.json tokenizer_config.json \
  viterbi_calibration.json onnx/model_q4.onnx onnx/model_q4.onnx_data &
wait
echo "Models ready."
