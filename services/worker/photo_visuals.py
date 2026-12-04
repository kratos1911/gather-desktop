"""Versioned visual photo features from a verified local checkpoint."""
import base64
import hashlib
import io
import json
import math
from pathlib import Path
import re
import sys

REVISION = "75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2"
MODEL_SHA256 = "612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b"
VOCABULARY = ("red car", "blue car", "red bicycle", "blue bicycle", "dog",
              "cats", "bee", "bus", "invoice", "beach", "person", "people",
              "portrait", "two people")
# Provisional cutoff from the local benchmark. Review on independent photos before release.
LABEL_THRESHOLD = .02
# Pair prompts have much lower raw scores than object prompts. Admit a lower
# score only when the pair label clearly leads the entire vocabulary.
PAIR_LABEL_MINIMUM = .0004
PAIR_LABEL_MARGIN = 1.5
MAX_THUMBNAIL_BYTES = 8192
PIXEL_SIDE = 224


def file_hash(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_weights(model, path, torch):
    """Read the pinned float32 checkpoint in chunks to bound Windows RAM use."""
    parameters = model.state_dict()
    with path.open("rb") as stream, torch.no_grad():
        header_size = int.from_bytes(stream.read(8), "little")
        if not 0 < header_size <= 8 * 1024 * 1024:
            raise ValueError("Invalid checkpoint header size.")
        header = json.loads(stream.read(header_size))
        header.pop("__metadata__", None)
        if set(header) != set(parameters):
            raise ValueError("Checkpoint and model tensor names differ.")
        for name, target in parameters.items():
            entry = header[name]
            start, end = entry["data_offsets"]
            if (entry["dtype"] != "F32" or tuple(entry["shape"]) != tuple(target.shape)
                    or end - start != target.numel() * 4):
                raise ValueError(f"Unexpected tensor metadata for {name}.")
            stream.seek(8 + header_size + start)
            flat = target.view(-1)
            block_elements = 2 * 1024 * 1024
            for offset in range(0, flat.numel(), block_elements):
                length = min(block_elements, flat.numel() - offset)
                raw = bytearray(length * 4)
                if stream.readinto(raw) != len(raw):
                    raise ValueError(f"Incomplete checkpoint tensor {name}.")
                flat[offset:offset + length].copy_(torch.frombuffer(raw, dtype=torch.float32))


def label_prompts(labels):
    return [prompt for label in labels
            for prompt in (label, f"a photo of {label}", f"a photo of a {label}")]


def prepare_pixels(raw):
    from PIL import Image
    from services.worker.image_processing import _decode

    image = _decode(raw)
    pixels = image.resize((PIXEL_SIDE, PIXEL_SIDE), Image.Resampling.BICUBIC)
    image.thumbnail((128, 128))
    for quality in (65, 45):
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=quality, optimize=True)
        thumbnail = buffer.getvalue()
        if 0 < len(thumbnail) <= MAX_THUMBNAIL_BYTES:
            return {"rgb": base64.b64encode(pixels.tobytes()).decode("ascii"),
                    "thumbnail_base64": base64.b64encode(thumbnail).decode("ascii")}
    raise ValueError("invalid_photo_thumbnail")


def validate_pixels(payload, _raw):
    from services.worker.image_processing import ImageError

    try:
        if type(payload) is not dict or set(payload) != {"rgb", "thumbnail_base64"}:
            raise ValueError()
        pixels = base64.b64decode(payload["rgb"], validate=True)
        thumbnail = base64.b64decode(payload["thumbnail_base64"], validate=True)
        if (len(pixels) != PIXEL_SIDE * PIXEL_SIDE * 3 or len(thumbnail) > MAX_THUMBNAIL_BYTES
                or not thumbnail.startswith(b'\xff\xd8\xff')):
            raise ValueError()
    except (ValueError, TypeError):
        raise ImageError("image_invalid_output") from None
    return payload


def visual_result(scores, prepared):
    if len(scores) != len(VOCABULARY) or any(not math.isfinite(score) or not 0 <= score <= 1 for score in scores):
        raise ValueError("invalid_photo_scores")
    matches = sorted(zip(VOCABULARY, scores), key=lambda item: -item[1])
    labels = [label for label, confidence in matches if confidence >= LABEL_THRESHOLD][:10]
    (best_label, best_score), (_, runner_up) = matches[:2]
    if (not labels and best_label == "two people" and best_score >= PAIR_LABEL_MINIMUM
            and best_score >= runner_up * PAIR_LABEL_MARGIN):
        labels = [best_label]
    return {"revision": REVISION, "labels": labels, "thumbnail_base64": prepared["thumbnail_base64"]}


class PhotoDecoder:
    def prepare(self, raw, *, cancel=None):
        from services.worker.document_parser import extract
        from services.worker.image_processing import ERRORS, ImageError

        return extract(raw, script=Path(__file__).resolve(), validate=validate_pixels,
                       error=ImageError, prefix="image", child_errors=ERRORS, cancel=cancel)

    def index(self, raw, *, cancel=None):
        return self.index_prepared(self.prepare(raw, cancel=cancel))


class OnnxPhotoIndexer(PhotoDecoder):
    """Run only the vision encoder and precomputed label scoring in production."""
    def __init__(self, model_path):
        import onnxruntime

        graph = model_path / "photo.onnx"
        manifest = json.loads((model_path / "manifest.json").read_text(encoding="utf-8"))
        digest = manifest.get("sha256", "")
        if (manifest.get("revision") != REVISION or tuple(manifest.get("labels", [])) != VOCABULARY
                or not re.fullmatch("[0-9a-f]{64}", digest) or file_hash(graph) != digest):
            raise ValueError("invalid_photo_graph")
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_ENABLE_BASIC
        self.session = onnxruntime.InferenceSession(str(graph), options, providers=["CPUExecutionProvider"])

    def index_prepared(self, prepared):
        import numpy as np

        validate_pixels(prepared, None)
        rgb = np.frombuffer(base64.b64decode(prepared["rgb"]), dtype=np.uint8)
        pixels = rgb.reshape(PIXEL_SIDE, PIXEL_SIDE, 3).astype(np.float32)
        pixels *= np.float32(1 / 255)
        pixels -= np.float32(.5)
        pixels *= np.float32(2)
        tensor = np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])
        scores, = self.session.run(["scores"], {"pixel_values": tensor})
        return visual_result(scores[0].tolist(), prepared)


class PhotoIndexer(PhotoDecoder):
    """Reference implementation for evaluation and exporting runtime weights."""
    def __init__(self, model_path):
        import torch
        from transformers import AutoConfig, AutoModel, AutoProcessor

        path = model_path / "model.safetensors"
        if file_hash(path) != MODEL_SHA256:
            raise ValueError("invalid_photo_checkpoint")
        self.torch = torch
        self.processor = AutoProcessor.from_pretrained(model_path, local_files_only=True, use_fast=False)
        self.model = AutoModel.from_config(AutoConfig.from_pretrained(model_path, local_files_only=True))
        load_weights(self.model, path, torch)
        self.model.eval()
        with torch.inference_mode():
            inputs = self.processor(text=label_prompts(VOCABULARY), return_tensors="pt",
                                    padding="max_length", truncation=True, max_length=64)
            self.text_vectors = torch.nn.functional.normalize(self.model.get_text_features(**inputs), dim=-1)

    def index_prepared(self, prepared):
        from PIL import Image

        torch = self.torch
        validate_pixels(prepared, None)
        image = Image.frombytes("RGB", (PIXEL_SIDE, PIXEL_SIDE), base64.b64decode(prepared["rgb"]))
        with torch.inference_mode():
            vector = self.model.get_image_features(**self.processor(images=image, return_tensors="pt"))
            vector = torch.nn.functional.normalize(vector, dim=-1)
            logits = self.text_vectors @ vector.T * self.model.logit_scale.exp() + self.model.logit_bias
            scores = logits.sigmoid().reshape(len(VOCABULARY), 3).amax(dim=1)
        return visual_result(scores.tolist(), prepared)


def _child():
    from services.worker.document_parser import limits
    from services.worker.image_processing import ImageError, MAX_BYTES

    try:
        limits()
        sys.stdout.write(json.dumps(prepare_pixels(sys.stdin.buffer.read(MAX_BYTES + 1))))
        return 0
    except Exception as error:
        sys.stdout.write(json.dumps({"error": str(error) if isinstance(error, ImageError) else "image_invalid"}))
        return 1


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    raise SystemExit(_child() if sys.argv[1:] == ["--child"] else 2)
