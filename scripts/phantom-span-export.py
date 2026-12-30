"""Export a fixed, CPU-only, unpadded UltraBERT token classifier to ONNX.

The source is an Apache-2.0 Safetensors checkpoint. We read only tensor data
and configuration. No Hugging Face Python code, pickle or remote code runs.
Keep large initializers in a separate file to bound conversion memory.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import urllib.request

import numpy as np
import onnx
from onnx import TensorProto as T, helper as h, numpy_helper
from safetensors import safe_open

REVISION = "3bf27bcee9703016cb1e086ba647664e66fdf3b9"
SOURCE = "https://huggingface.co/KRLabsOrg/lettucedect-ultrabert-380m/resolve/" + REVISION + "/"
HASHES = {
    "config.json": "1897f0e9bd23215a575281f901710ee70ff00d4338ea1145d032531bcaf2b330",
    "tokenizer.json": "38734bb17ef19f84c67b5eb5692bea19801ffd02cb5c5ffc11429e76b0242e08",
    "tokenizer_config.json": "649781df90d51837dd6ba951a89fae07c985a9eacfd781d84002d480c3cb0b6e",
    "README.md": "9d168ddf12e447fca514f260e0a0689410cea054549ed7f41fdd2498860f36d9",
    "model.safetensors": "0bc56eae0b4e8d2fccfcccb66831f17a3e6631274614e4850842d6357a273bdb",
}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def prepare(source, target):
    source.mkdir(parents=True, exist_ok=True)
    target.mkdir(parents=True, exist_ok=True)
    for name, expected in HASHES.items():
        path = source / name
        if not path.exists():
            with urllib.request.urlopen(SOURCE + name, timeout=240) as response, path.open("wb") as out:
                shutil.copyfileobj(response, out)
        if sha(path) != expected:
            raise ValueError("Unexpected file " + name)
        if name != "model.safetensors":
            shutil.copyfile(path, target / name)
    return json.loads((source / "config.json").read_text(encoding="utf-8"))


class Exporter:
    def __init__(self, tensors, data):
        self.tensors, self.data = tensors, data
        self.nodes, self.initializers = [], []
        self.names = 0

    def name(self):
        self.names += 1
        return "x" + str(self.names)

    def constant(self, a, dtype=np.float32):
        array = np.asarray(a, dtype=dtype)
        name = self.name()
        if array.nbytes < 65536:
            var = numpy_helper.from_array(array, name=name)
        else:
            offset = self.data.tell()
            self.data.write(np.ascontiguousarray(array).data)
            var = T()
            var.name = name
            var.data_type = h.np_dtype_to_tensor_dtype(array.dtype)
            var.dims.extend(array.shape)
            var.data_location = T.EXTERNAL
            for key, value in (("location", Path(self.data.name).name), ("offset", offset), ("length", array.nbytes)):
                entry = var.external_data.add()
                entry.key, entry.value = key, str(value)
        self.initializers.append(var)
        return name

    def op(self, op, *args, count=1, **attrs):
        out = [self.name() for _ in range(count)]
        self.nodes.append(h.make_node(op, list(args), out, **attrs))
        return out[0] if count == 1 else out

    def int64(self, value):
        return self.constant(value, np.int64)

    def tensor(self, name):
        return self.tensors.get_tensor(name)

    def linear(self, x, name):
        # Per-output symmetric int8 weights, runtime-scaled activations.
        weight = self.tensor(name + ".weight")
        scale = np.maximum(np.max(np.abs(weight), axis=1) / 127, 1e-9)
        quantized = np.rint(weight / scale[:, None]).clip(-127, 127).astype(np.int8)
        w = self.constant(quantized.T, np.int8)
        width = self.op("ReduceMax", self.op("Abs", x), axes=[-1], keepdims=1)
        s = self.op("Max", self.op("Div", width, self.constant(127)), self.constant(1e-10))
        shifted = self.op("Add", self.op("Round", self.op("Div", x, s)), self.constant(128))
        q = self.op("Cast", shifted, to=T.UINT8)
        prod = self.op("MatMulInteger", q, w, self.constant(128, np.uint8), self.zero)
        scaled = self.op("Mul", s, self.constant(scale))
        return self.op("Mul", self.op("Cast", prod, to=T.FLOAT), scaled)

    def norm(self, x, name):
        mean = self.op("ReduceMean", self.op("Mul", x, x), axes=[-1], keepdims=1)
        unit = self.op("Div", x, self.op("Sqrt", self.op("Add", mean, self.epsilon)))
        return self.op("Mul", unit, self.constant(self.tensor(name + ".weight")))

    def embeddings(self):
        w = self.tensor("ultrabert.embed_tokens.weight")
        scale = np.empty((w.shape[0], 1), np.float32)
        quantized = np.empty(w.shape, np.int8)
        for i in range(0, len(w), 256):
            sl = slice(i, i + 256)
            scale[sl] = np.maximum(np.max(np.abs(w[sl]), axis=1, keepdims=True) / 127, 1e-9)
            quantized[sl] = np.rint(w[sl] / scale[sl]).clip(-127, 127)
        rows = self.op("Gather", self.constant(quantized, np.int8), "input_ids", axis=0)
        scales = self.op("Gather", self.constant(scale), "input_ids", axis=0)
        return self.op("Mul", self.op("Cast", rows, to=T.FLOAT), scales)

    def rotate(self, x, cos, sin):
        left, right = self.op("Split", x, count=2, axis=-1)
        rotated = self.op("Concat", self.op("Neg", right), left, axis=-1)
        return self.op("Add", self.op("Mul", x, cos), self.op("Mul", rotated, sin))

    def graph(self, config):
        assert config["num_hidden_layers"] == 24 and config["hidden_size"] == 1024
        assert config["head_dim"] == 128 and config["num_key_value_heads"] == 8
        assert config["id2label"] == {"0": "supported", "1": "hallucinated"}
        assert set(config["attention_windows"]) == {128, None}
        self.zero = self.constant(0, np.int8)
        self.epsilon = self.constant(config["rms_norm_eps"])
        factor = self.constant(128 ** -0.5)
        length = self.op("Gather", self.op("Shape", "input_ids"), self.int64(0), axis=0)
        position = self.op("Range", self.int64(0), length, self.int64(1))
        column = self.op("Unsqueeze", position, self.int64([1]))
        distance = self.op("Abs", self.op("Sub", position, column))
        outside = self.op("Greater", distance, self.int64(128))
        mask = self.op("Where", outside, self.constant(-10000), self.constant(0))
        pos = self.op("Cast", column, to=T.FLOAT)
        rotations = {}
        for base in sorted(set(config["rope_theta"])):
            omega = np.float32(base) ** (-np.arange(0, 128, 2, dtype=np.float32) / 128)
            angle = self.op("Mul", pos, self.constant(np.concatenate((omega, omega))))
            rotations[base] = self.op("Cos", angle), self.op("Sin", angle)
        sizes = self.int64([-1, 8, 128])
        merged = self.int64([-1, 1024])
        x = self.embeddings()
        for i, window in enumerate(config["attention_windows"]):
            prefix = f"ultrabert.layers.{i}."
            norm = self.norm(x, prefix + "input_layernorm")
            cos, sin = rotations[config["rope_theta"][i]]
            heads = []
            for key in "qkv":
                scores = self.linear(norm, prefix + "self_attn." + key + "_proj")
                heads.append(self.op("Transpose", self.op("Reshape", scores, sizes), perm=[1, 0, 2]))
            q, k = (self.rotate(v, cos, sin) for v in heads[:2])
            dot = self.op("MatMul", q, self.op("Transpose", k, perm=[0, 2, 1]))
            scores = self.op("Mul", dot, factor)
            if window is not None:
                scores = self.op("Add", scores, mask)
            weights = self.op("Softmax", scores, axis=-1)
            attention = self.op("MatMul", weights, heads[2])
            flattened = self.op("Reshape", self.op("Transpose", attention, perm=[1, 0, 2]), merged)
            x = self.op("Add", x, self.linear(flattened, prefix + "self_attn.o_proj"))
            norm = self.norm(x, prefix + "post_attention_layernorm")
            gate = self.linear(norm, prefix + "mlp.gate_proj")
            silu = self.op("Mul", gate, self.op("Sigmoid", gate))
            up = self.linear(norm, prefix + "mlp.up_proj")
            feed = self.linear(self.op("Mul", silu, up), prefix + "mlp.down_proj")
            x = self.op("Add", x, feed)
        head = self.norm(x, "ultrabert.norm")
        logits = self.op("MatMul", head, self.constant(self.tensor("classifier.weight").T))
        self.nodes.append(h.make_node("Add", [logits, self.constant(self.tensor("classifier.bias"))], ["logits"]))
        return h.make_graph(self.nodes, "Phantom offline span checker",
                            [h.make_tensor_value_info("input_ids", T.INT64, ["tokens"])],
                            [h.make_tensor_value_info("logits", T.FLOAT, ["tokens", 2])],
                            self.initializers)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=Path(".test-artifacts/phantom-v2/ultra"))
    parser.add_argument("--target", type=Path, default=Path(".test-artifacts/phantom-v2/spans"))
    args = parser.parse_args()
    config = prepare(args.source, args.target)
    license_file = args.target.parent / "guard" / "LICENSE"
    if license_file.is_file() and sha(license_file) == "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30":
        shutil.copyfile(license_file, args.target / "LICENSE")
    (args.target / "NOTICE.txt").write_text(
        "LettuceDetect UltraBERT 380M. Published by KRLabsOrg under the Apache License 2.0.\n"
        + SOURCE.replace("/resolve/", "/tree/") + "\n"
        + "Modified by Bodhin for Phantom. Exported to ONNX with int8 weights and per-token activation scaling.\n",
        encoding="utf-8", newline="\n",
    )
    weights = args.target / "classifier.data"
    file = args.target / "classifier.onnx"
    with safe_open(str(args.source / "model.safetensors"), framework="numpy") as tensors, weights.open("wb") as data:
        graph = Exporter(tensors, data).graph(config)
    model = h.make_model(graph, opset_imports=[h.make_opsetid("", 17)], ir_version=9)
    file.write_bytes(model.SerializeToString())
    onnx.checker.check_model(str(file))
    for path in [file, weights]:
        print(path.name, sha(path), path.stat().st_size)


if __name__ == "__main__":
    main()
