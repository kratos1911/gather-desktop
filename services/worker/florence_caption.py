"""Pinned Florence-2 candidate, using the same disposable image decoder as Gather."""
import base64
import re
from threading import Lock, Timer

from services.worker.photo_caption import MAX_DESCRIPTION, CaptionUnavailable
from services.worker.photo_visuals import PhotoDecoder, PIXEL_SIDE, file_hash, validate_pixels


MODEL_REVISION = "e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f"
HASHES = {
    "vision_encoder_quantized.onnx": "3b79d54f23f666f731549db23cb070c35a979ce19cbd9720e90e67a78dc9768c",
    "embed_tokens_quantized.onnx": "6b2258db1c8ee9b160576ccde3cd3814d83a2edaed0dd1c6ca9ff3c38fa62214",
    "encoder_model_quantized.onnx": "f4ad7a68f1fb875d3bcf735ea14a7021b7ba7e83baf7cf10289881b4ed6d9b85",
    "decoder_model_quantized.onnx": "c529b26bafce2ee76f886f3a0e374bb646b07a6d8b7640fd8a50d7a48843dd67",
    "tokenizer.json": "d69dcdb2323e124ac4f800cb9863ddccea0d7bb11e16125e8df3bd60f2f8aeac",
}
VISION_SIDE = 768
MAX_GENERATED_TOKENS = 32
CAPTION_SECONDS = 12


class FlorencePhotoCaptioner(PhotoDecoder):
    model_revision = MODEL_REVISION

    def __init__(self, model_path, *, vision_side=VISION_SIDE, optimize=True, lazy=False):
        if vision_side not in (224, 384, 512, 576, 768):
            raise ValueError("invalid_florence_size")
        self.vision_side = vision_side
        for name in HASHES:
            if not (model_path / name).is_file():
                raise ValueError("invalid_florence_model")
        self._model_path = model_path
        self._optimize = optimize
        self._load_lock = Lock()
        self._loaded = False
        if not lazy:
            self._ensure_loaded()

    def _ensure_loaded(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        with self._load_lock:
            if self._loaded:
                return
            for name, expected in HASHES.items():
                if file_hash(self._model_path / name) != expected:
                    raise ValueError("invalid_florence_model")
            options = ort.SessionOptions()
            options.intra_op_num_threads = 1
            options.inter_op_num_threads = 1
            options.enable_cpu_mem_arena = False
            options.graph_optimization_level = (ort.GraphOptimizationLevel.ORT_ENABLE_ALL if self._optimize
                                                else ort.GraphOptimizationLevel.ORT_ENABLE_BASIC)

            def session(name):
                return ort.InferenceSession(str(self._model_path / name), options, providers=["CPUExecutionProvider"])
            self.vision, self.tokens, self.encoder, self.decoder, self.tokenizer = (
                session("vision_encoder_quantized.onnx"), session("embed_tokens_quantized.onnx"),
                session("encoder_model_quantized.onnx"), session("decoder_model_quantized.onnx"),
                Tokenizer.from_file(str(self._model_path / "tokenizer.json")),
            )
            self.run_options = ort.RunOptions
            self._loaded = True

    def describe(self, raw, *, cancel=None):
        return self.describe_prepared(self.prepare(raw, cancel=cancel), cancel=cancel)

    def describe_prepared(self, prepared, *, cancel=None):
        import numpy as np
        from PIL import Image

        validate_pixels(prepared, None)
        if cancel is not None and cancel.is_set():
            raise CaptionUnavailable()
        try:
            self._ensure_loaded()
        except Exception:
            raise CaptionUnavailable() from None
        image = Image.frombytes("RGB", (PIXEL_SIDE, PIXEL_SIDE), base64.b64decode(prepared["rgb"]))
        pixels = np.asarray(image.resize((self.vision_side, self.vision_side), Image.Resampling.BICUBIC), dtype=np.float32)
        mean = np.array([.485, .456, .406], dtype=np.float32)
        deviation = np.array([.229, .224, .225], dtype=np.float32)
        pixels = (pixels / np.float32(255) - mean) / deviation
        pixels = np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])
        options = self.run_options()
        timer = Timer(CAPTION_SECONDS, lambda: setattr(options, "terminate", True))
        timer.daemon = True

        def check():
            if options.terminate or (cancel is not None and cancel.is_set()):
                raise CaptionUnavailable()

        def embeddings(ids):
            return self.tokens.run(["inputs_embeds"], {"input_ids": np.asarray([ids], dtype=np.int64)}, options)[0]

        timer.start()
        try:
            check()
            features, = self.vision.run(["image_features"], {"pixel_values": pixels}, options)
            text = embeddings(self.tokenizer.encode("What does the image describe?").ids)
            combined = np.concatenate((features, text), axis=1)
            mask = np.ones(combined.shape[:2], dtype=np.int64)
            check()
            hidden, = self.encoder.run(["last_hidden_state"], {"inputs_embeds": combined, "attention_mask": mask}, options)
            # Florence-2 uses decoder start/EOS 2 and forces BOS 0.
            generated = [2, 0]
            for _ in range(MAX_GENERATED_TOKENS):
                check()
                logits, = self.decoder.run(["logits"], {
                    "inputs_embeds": embeddings(generated),
                    "encoder_hidden_states": hidden,
                    "encoder_attention_mask": mask,
                }, options)
                token = int(np.argmax(logits[0, -1]))
                if token == 2:
                    break
                generated.append(token)
            description = self.tokenizer.decode(generated[2:], skip_special_tokens=True)
            return " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", description).split())[:MAX_DESCRIPTION].strip() or None
        except Exception:
            raise CaptionUnavailable() from None
        finally:
            timer.cancel()
