# Phantom offline evidence matching

Phantom can run a local natural language inference model to score how a supplied evidence passage relates to a claim. It assigns probabilities for contradiction, entailment and neutral. Neutral means the passage may lack enough information to support or contradict the claim. The model can misread dates, quantities, scope and other details. Use its scores as one signal alongside the source text.

## Build the optional bundle

Use Node.js 22 or later, `curl` and `tar` from the repository root. The second build step packages the larger source comparison model for Windows x64.

```sh
node scripts/phantom-nli-build.mjs
node scripts/phantom-guard-build.mjs
npm run test:phantom
```

The build downloads fixed model and runtime versions, verifies SHA-256 hashes, and assembles the ignored `release/Phantom/nli/` directory. MiniLM and its runtime use about 96 MB. The full Windows bundle with both models is about 421 MB. Electron Builder copies this directory to `resources/phantom-nli/`. The preview build checks that both bundles are present. The app runs model comparisons in a worker separate from the live rules. When assets or memory are unavailable, the meter continues with the checks it can run.

`desktop/phantom-nli/index.mjs` exports `available()` and `inferPairs([{ premise, hypothesis }])`. Use the evidence as the premise and the claim as the hypothesis. `inferPairs` returns `null` when the asset bundle is missing. An unreadable or invalid bundle can reject, so callers should handle both outcomes. The model takes up to 256 tokens per pair and truncates longer text. Inference uses one WebAssembly thread and reads its assets from disk.

On the Windows development machine, the Electron 45.8.2 worker took 429–556 ms for the first short pair and a median of 28–30 ms per warmed pair. All six fixed regression cases passed. A separate nine-pair spot check had three errors, including a high-scoring false contradiction between monthly billing and data export availability.

## Source comparison

The second classifier compares the reply with an attachment, a completed read action or approved web excerpts. With one short source, Phantom first compares the full supplied excerpt to the response. A score below 0.50 triggers a closer look at individual statements. A whole-answer concern without a localized passage stays visible at 42. At most six pairs get a normal review and up to twenty get a deep review. A passage can be incomplete. Weak support alone never raises the score to 75.

The native ONNX runtime uses CPU execution and two intra-op threads. The app skips this larger classifier when available system memory is at or under 1.5 GiB. Below 512 MiB it skips both. The **Compare source passages** switch disables the larger classifier while leaving text rules and the smaller model available. Local inference uses bundled files. Neither classifier downloads weights during chat.

## Sources and licenses

- [Horizon Labs hallucination-guard-small](https://huggingface.co/Horizon-Labs/hallucination-guard-small/tree/de598b4cc414e19b3572160b1aa02e874a5b6a82) uses Apache 2.0. Its included NOTICE covers the underlying mmBERT license. The authors list the RAGTruth training split among its training sources. The Windows build includes the model card, license, notices and the MIT-licensed ONNX Runtime Node 1.22.0 files.

- Model weights and tokenizer data come from the pinned Apache-2.0 MiniLM2 cross-encoder revision. The six-layer English classifier was trained on SNLI and MultiNLI. The bundle uses the published signed int8 ONNX weights and includes the model card and Apache license. [Pinned model revision](https://huggingface.co/cross-encoder/nli-MiniLM2-L6-H768/tree/b95119ce93d3e065de6214e38cd4a97b0f2f2c6d)
- ONNX Runtime Web and Common 1.22.0 use the MIT license. The build rewrites Web's package import to point to the bundled Common files and includes the ONNX Runtime license and third-party notices. [ONNX Runtime 1.22.0](https://github.com/microsoft/onnxruntime/tree/v1.22.0)
- Hugging Face Tokenizers.js 0.3.0 uses the Apache-2.0 license. [Tokenizers.js 0.3.0](https://github.com/huggingface/tokenizers.js/tree/v0.3.0)
