"""Export the pinned photo checkpoint as a single CPU-serving ONNX graph."""
import argparse
import json
from pathlib import Path

import torch

from services.worker.photo_visuals import (
    PIXEL_SIDE, REVISION, VOCABULARY, OnnxPhotoIndexer, PhotoIndexer, file_hash, prepare_pixels,
)


class PhotoGraph(torch.nn.Module):
    def __init__(self, reference):
        super().__init__()
        self.vision = reference.model.vision_model
        self.register_buffer("text_vectors", reference.text_vectors.clone())
        self.register_buffer("scale", reference.model.logit_scale.detach().exp())
        self.register_buffer("bias", reference.model.logit_bias.detach().clone())

    def forward(self, pixel_values):
        pooled = self.vision(pixel_values=pixel_values).pooler_output
        features = torch.nn.functional.normalize(pooled, dim=-1)
        logits = features @ self.text_vectors.T * self.scale + self.bias
        return logits.sigmoid().reshape(1, len(VOCABULARY), 3).amax(dim=2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("fixtures", nargs="+", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(2)
    reference = PhotoIndexer(args.checkpoint)
    # The reference parity check only needs vision and the computed prompts.
    del reference.model.text_model
    args.output.mkdir(parents=True, exist_ok=True)
    graph_path = args.output / "photo.onnx"
    graph = PhotoGraph(reference).eval()
    with torch.no_grad():
        torch.onnx.export(
            graph, (torch.zeros(1, 3, PIXEL_SIDE, PIXEL_SIDE),), str(graph_path),
            input_names=["pixel_values"], output_names=["scores"], opset_version=18, dynamo=False,
        )
    (args.output / "manifest.json").write_text(json.dumps({
        "revision": REVISION, "labels": VOCABULARY, "sha256": file_hash(graph_path),
    }), encoding="utf-8")
    runtime = OnnxPhotoIndexer(args.output)
    for fixture in args.fixtures:
        prepared = prepare_pixels(fixture.read_bytes())
        expected = reference.index_prepared(prepared)
        actual = runtime.index_prepared(prepared)
        if expected != actual:
            raise ValueError(f"Runtime labels differ on {fixture.name}: {expected['labels']} vs {actual['labels']}")
        print(f"{fixture.name}: {', '.join(actual['labels'])}", flush=True)


if __name__ == "__main__":
    main()
