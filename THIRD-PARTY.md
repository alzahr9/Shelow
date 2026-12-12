# Third-party components

Shelow bundles or links against the following projects. Their licenses apply to those
components; the Shelow application code itself is proprietary (see LICENSE).

| Component | License | Notes |
| --- | --- | --- |
| Electron | MIT | Desktop runtime |
| Node.js | MIT | Runtime libraries bundled by Electron |
| better-sqlite3 | MIT | SQLite driver, native module |
| SQLite | Public domain | Embedded database |
| Preact | MIT | UI library |
| htm | Apache-2.0 | JSX-like templating |
| whisper.cpp | MIT | Speech recognition, bundled server build |
| ggml | MIT | Tensor library used by whisper.cpp and llama.cpp |
| llama.cpp | MIT | Local language model server, bundled build |
| Qwen2.5-3B-Instruct | Apache-2.0 | Local model weights (`qwen2.5-3b-instruct-q4_k_m.gguf`), © Alibaba Cloud |
| Whisper model weights | MIT | OpenAI Whisper, quantized ggml conversions |
| Electron (Chromium) | BSD-3-Clause and others | See `LICENSES.chromium.html` in the packaged app |

Packaged builds copy `LICENSE` and the upstream license files into the install folder.
If you redistribute a build, keep those files together with the binaries.
