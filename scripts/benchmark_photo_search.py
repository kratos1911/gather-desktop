"""Evaluate a pinned local SigLIP 2 checkpoint and prefix lookup on labeled fixtures."""

import argparse
import hashlib
import json
import math
import statistics
import time
from pathlib import Path


REVISION = "75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2"
MODEL_SHA256 = "612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b"
REFERENCE = {
    "cats": "https://images.cocodataset.org/val2017/000000039769.jpg",
    "bee": "https://huggingface.co/datasets/huggingface/documentation-images/resolve/main/bee.jpg",
    "bus": "https://raw.githubusercontent.com/ultralytics/assets/main/im/bus.jpg",
    "dog": "https://raw.githubusercontent.com/pytorch/hub/master/images/dog.jpg",
}
VOCABULARY = ("red car", "blue car", "red bicycle", "blue bicycle", "dog",
              "cats", "bee", "bus", "invoice", "beach")
QUERIES = (
    ("red car", "red-car"), ("blue car", "blue-car"),
    ("red bicycle", "red-bicycle"), ("blue bicycle", "blue-bicycle"),
    ("crimson automobile", "red-car"), ("a blue sedan", "blue-car"),
    ("a red bike with two wheels", "red-bicycle"), ("a blue bike", "blue-bicycle"),
    ("a dog sitting by a window", "dog"), ("a puppy indoors", "dog"),
    ("an invoice screenshot", "invoice"), ("a billing document", "invoice"),
    ("two cats", "cats"), ("a pair of cats resting", "cats"),
    ("a bee on a flower", "bee"), ("an insect visiting a flower", "bee"),
    ("city bus", "bus"), ("a large passenger bus", "bus"),
    ("purple car", None), ("a snowboarder", None),
    ("an elephant", None), ("a photo of a submarine", None),
)


def fixtures(output, reference):
    from PIL import Image, ImageDraw

    output.mkdir(parents=True, exist_ok=True)
    rows = []
    for group in ("red-car", "blue-car", "red-bicycle", "blue-bicycle", "dog", "invoice"):
        for variant in range(2):
            image = Image.new("RGB", (320, 250), ("#ebe6d9", "#dbe7ef")[variant])
            draw = ImageDraw.Draw(image)
            shift = 16 * variant
            color = "#d12227" if group.startswith("red") else "#175ab8"
            if group.endswith("car"):
                draw.rectangle((0, 178, 320, 250), fill="#747775")
                draw.polygon([(55 + shift, 151), (101 + shift, 143), (126 + shift, 103),
                              (194 + shift, 103), (235 + shift, 142), (268 + shift, 155),
                              (268 + shift, 191), (55 + shift, 191)], fill=color)
                draw.polygon([(116 + shift, 141), (134 + shift, 111),
                              (187 + shift, 111), (216 + shift, 141)], fill="#c9e8ee")
                for x in (100 + shift, 221 + shift):
                    draw.ellipse((x - 24, 167, x + 24, 215), fill="#242527")
                    draw.ellipse((x - 10, 181, x + 10, 201), fill="#acafb3")
            elif group.endswith("bicycle"):
                for x in (85 + shift, 229 + shift):
                    draw.ellipse((x - 47, 116, x + 47, 210), outline="#252825", width=6)
                points = [(85 + shift, 163), (123 + shift, 116), (152 + shift, 163),
                          (207 + shift, 111), (123 + shift, 116)]
                draw.line(points, fill=color, width=8)
                draw.line([(207 + shift, 111), (229 + shift, 163)], fill=color, width=8)
                draw.line([(207 + shift, 111), (193 + shift, 85), (219 + shift, 82)], fill="#252825", width=6)
                draw.line([(110 + shift, 102), (138 + shift, 102)], fill="#252825", width=7)
            elif group == "dog":
                draw.rectangle((166, 28, 277, 133), fill="#9ed2ed", outline="#6d503c", width=9)
                draw.line([(221, 28), (221, 133)], fill="#6d503c", width=5)
                draw.ellipse((100 + shift, 117, 209 + shift, 229), fill="#ac7951")
                draw.ellipse((74 + shift, 72, 159 + shift, 152), fill="#c48d60")
                draw.ellipse((126 + shift, 83, 149 + shift, 151), fill="#77563d")
                draw.ellipse((66 + shift, 107, 111 + shift, 135), fill="#e0b98c")
                draw.ellipse((69 + shift, 110, 82 + shift, 122), fill="#26201f")
                draw.ellipse((100 + shift, 96, 108 + shift, 104), fill="#26201f")
            else:
                draw.rectangle((64, 17, 256, 235), fill="white")
                draw.text((87, 38), f"INVOICE 104{variant}", fill="black", font_size=21)
                for line in range(6):
                    y = 83 + line * 20
                    draw.line([(83, y), (237, y)], fill="#8d939c", width=2)
                draw.text((92, 207), "TOTAL DUE", fill="black", font_size=14)
            file = output / f"{group}-{variant}.png"
            image.save(file)
            rows.append((group, file))
    for group in REFERENCE:
        file = reference / f"{group}.jpg"
        if file.is_file():
            rows.append((group, file))
    return rows


def lookup(index, phrase):
    normalized = " ".join(phrase.casefold().split())
    return sorted({item for label, items in index.items()
                   if normalized and label.startswith(normalized) for item in items})


def stats(samples):
    return {"p50": round(statistics.median(samples), 3),
            "p95": round(sorted(samples)[math.ceil(len(samples) * .95) - 1], 3)}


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


def run(model_path, output, threshold, threads):
    from PIL import Image
    import torch
    from transformers import AutoConfig, AutoModel, AutoProcessor

    if file_hash(model_path / "model.safetensors") != MODEL_SHA256:
        raise ValueError("The model weights do not match the pinned checkpoint.")
    torch.set_num_threads(threads)
    rows = fixtures(output / "fixtures", output / "reference")
    groups = {group for group, _ in rows}
    queries = [(query, group) for query, group in QUERIES if group is None or group in groups]
    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(model_path, local_files_only=True, use_fast=False)
    config = AutoConfig.from_pretrained(model_path, local_files_only=True)
    model = AutoModel.from_config(config)
    load_weights(model, model_path / "model.safetensors", torch)
    model.eval()
    load_ms = (time.perf_counter() - started) * 1000

    def text_features(text):
        tokens = processor(text=text, return_tensors="pt", max_length=64,
                           padding="max_length", truncation=True)
        features = model.get_text_features(**tokens)
        return torch.nn.functional.normalize(features, dim=-1)

    def confidence(words, images):
        return (words @ images.T * model.logit_scale.exp() + model.logit_bias).sigmoid()

    timings, details = [], []
    index_started = time.perf_counter()
    with torch.inference_mode():
        features = []
        for start in range(0, len(rows), 4):
            images = []
            for _, path in rows[start:start + 4]:
                with Image.open(path) as image:
                    images.append(image.convert("RGB"))
            features.append(model.get_image_features(**processor(images=images, return_tensors="pt")))
        visuals = torch.nn.functional.normalize(torch.cat(features), dim=-1)
        label_prompts = [prompt for label in VOCABULARY
                         for prompt in (label, f"a photo of {label}", f"a photo of a {label}")]
        scores = confidence(text_features(label_prompts), visuals)
        scores = scores.reshape(len(VOCABULARY), 3, len(rows)).amax(dim=1)
        index = {label: [rows[i][1].name for i, score in enumerate(scores[row]) if score >= threshold]
                 for row, label in enumerate(VOCABULARY)}
        index_ms = (time.perf_counter() - index_started) * 1000
        text_features(["warmup"])
        for query, relevant_group in queries:
            started = time.perf_counter()
            score = confidence(text_features([query]), visuals)[0]
            ranking = score.argsort(descending=True).tolist()
            timings.append((time.perf_counter() - started) * 1000)
            accepted = [i for i in ranking if score[i] >= threshold]
            details.append({
                "query": query, "relevant_group": relevant_group,
                "top_group": rows[ranking[0]][0], "top_confidence": round(score[ranking[0]].item(), 4),
                "hit_at_1": relevant_group is not None and rows[ranking[0]][0] == relevant_group,
                "hit_at_5": relevant_group is not None and any(rows[i][0] == relevant_group for i in ranking[:5]),
                "accepted": [rows[i][1].name for i in accepted[:5]],
            })
    local_timings = []
    for i in range(2500):
        query = VOCABULARY[i % len(VOCABULARY)]
        started = time.perf_counter_ns()
        lookup(index, query)
        local_timings.append((time.perf_counter_ns() - started) / 1e6)
    positives = [item for item in details if item["relevant_group"] is not None]
    negatives = [item for item in details if item["relevant_group"] is None]
    by_file = {path.name: group for group, path in rows}
    local_checks = []
    for label in VOCABULARY:
        expected = label.replace(" ", "-")
        results = lookup(index, label)
        relevant = sum(by_file[file] == expected for file in results)
        local_checks.append({"query": label, "results": len(results), "relevant": relevant,
                             "expected": sum(group == expected for group, _ in rows)})
    label_thresholds = []
    expected_labels = sum(group in {label.replace(" ", "-") for label in VOCABULARY} for group, _ in rows)
    for cutoff in (.01, .02, .04, .06, .10):
        predictions = [(VOCABULARY[label].replace(" ", "-"), rows[image][0])
                       for label, image in (scores >= cutoff).nonzero().tolist()]
        false_positives = sum(label != group for label, group in predictions)
        label_thresholds.append({"threshold": cutoff, "correct": len(predictions) - false_positives,
                                 "false_positives": false_positives, "expected": expected_labels})
    return {
        "revision": REVISION, "model_sha256": MODEL_SHA256,
        "threads": threads, "confidence_threshold": threshold,
        "fixture_count": len(rows), "model_load_ms": round(load_ms, 1),
        "index_ms": round(index_ms, 1), "query_ms": stats(timings),
        "lookup_ms": stats(local_timings), "lookup_samples": len(local_timings),
        "answerable": len(positives), "top1_hits": sum(x["hit_at_1"] for x in positives),
        "hit_at_5": sum(x["hit_at_5"] for x in positives),
        "absent": len(negatives), "absent_rejected": sum(not x["accepted"] for x in negatives),
        "fixtures": [{"file": path.name, "group": group,
                      "source": REFERENCE[group] if path.parent.name == "reference" else "generated illustration",
                      "sha256": file_hash(path)} for group, path in rows],
        "labels": index, "local_checks": local_checks, "label_thresholds": label_thresholds,
        "queries": details,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("output/photo-search"))
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--threshold", type=float, default=.1)
    args = parser.parse_args()
    if not 0 < args.threshold <= 1 or args.threads < 1:
        parser.error("threshold must be in (0, 1] and threads must be positive")
    report = run(args.model, args.output, args.threshold, args.threads)
    (args.output / "benchmark.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k not in ("fixtures", "labels", "queries")}, indent=2))


if __name__ == "__main__":
    main()
