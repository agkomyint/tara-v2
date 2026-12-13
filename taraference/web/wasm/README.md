# taraference in the browser

`crates/web` (`taraference-web`) builds taraference for `wasm32-unknown-unknown`:

- **Anywhere, no GPU:** `inspect(bytes)` reads a GGUF's header (name, architecture, config, sizes, and whether
  WebGPU can run it); `Tokens.fromGguf(bytes)` gives its tokenizer (`encode`, `decode`), chat template
  (`chatPrompt(messagesJson)`) and stop rule (`isStop`).
- **With WebGPU:** `await Text.load(bytes, context)` puts a Qwen2/Qwen2.5 dense model on the GPU with the same
  wgpu engine as `tarafer-wgpu` (context at most 2048); `await text.next(ids, temperature, topK, topP,
  repetitionPenalty)` feeds tokens and returns the next one; `reset`, `seed`, `info`.

CUDA and ONNX Runtime do not exist in a browser, so speech, images and the other text families are not offered.
The model comes from the page as bytes and nothing is sent anywhere. A browser tab holds the whole file in
memory while loading, so keep to small models (0.5B–1.5B, Q4/Q8).

## Build and try

```sh
wasm-pack build crates/web --target web --release --out-dir ../../web/wasm/pkg
cd web/wasm && python -m http.server 8080   # then open http://localhost:8080 in Chrome or Edge
```

`pkg/` is build output and is not committed. Lint for the browser with
`cargo clippy --target wasm32-unknown-unknown -p taraference-web -- -D warnings`.

Gaps: no real model has been run in a browser yet; the whole file is copied into wasm memory (4 GiB at most);
no worker thread, so the page waits on the GPU between tokens; not wired into Tara's web app.
