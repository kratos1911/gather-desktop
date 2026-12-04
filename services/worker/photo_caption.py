"""Opt-in, offline CPU caption generation with pinned quantized model files."""
import base64
import re
import threading

from services.worker.photo_visuals import PhotoDecoder, PIXEL_SIDE, file_hash, validate_pixels

MODEL_REVISION = "077550ae0729f9af280c9d885ea9b0380fc8e815"
HASHES = {
    "encoder.onnx": "6f6e2e27c11303cf533682184543333e7ecb930a734197a0272a1e408aba2766",
    "decoder.onnx": "4cd3a527b1acd9893dec2ef8f02b5e759c0365e365976a2f44313c6095a8a256",
    "tokenizer.json": "6e785cd4f004c9291dadeba7d8d1c2871318d368a1cfcd416c0571dcd8f11413",
}
MAX_DESCRIPTION = 240
MAX_GENERATED_TOKENS = 24
START_END_TOKEN = 50256
CAPTION_SECONDS = 10


class CaptionUnavailable(Exception):
    """A best-effort caption failure carries no provider or photo content."""


class OnnxPhotoCaptioner(PhotoDecoder):
    def __init__(self, model_path):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        for name, digest in HASHES.items():
            if file_hash(model_path / name) != digest:
                raise ValueError("invalid_photo_caption_model")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        self.encoder = ort.InferenceSession(str(model_path / "encoder.onnx"), options,
                                            providers=["CPUExecutionProvider"])
        self.decoder = ort.InferenceSession(str(model_path / "decoder.onnx"), options,
                                            providers=["CPUExecutionProvider"])
        self.tokenizer = Tokenizer.from_file(str(model_path / "tokenizer.json"))
        self.run_options = ort.RunOptions

    def describe(self, raw, *, cancel=None):
        return self.describe_prepared(self.prepare(raw, cancel=cancel), cancel=cancel)

    def describe_prepared(self, prepared, *, cancel=None):
        import numpy as np

        validate_pixels(prepared, None)
        rgb = np.frombuffer(base64.b64decode(prepared["rgb"]), dtype=np.uint8)
        rgb = rgb.reshape(PIXEL_SIDE, PIXEL_SIDE, 3).astype(np.float32)
        pixels = np.ascontiguousarray((rgb / np.float32(127.5) - 1).transpose(2, 0, 1)[None])
        options = self.run_options()
        timer = threading.Timer(CAPTION_SECONDS, lambda: setattr(options, "terminate", True))
        timer.daemon = True
        timer.start()
        generated = [START_END_TOKEN]
        try:
            if cancel is not None and cancel.is_set():
                raise CaptionUnavailable()
            hidden, = self.encoder.run(["last_hidden_state"], {"pixel_values": pixels}, options)
            for _ in range(MAX_GENERATED_TOKENS):
                if options.terminate or (cancel is not None and cancel.is_set()):
                    raise CaptionUnavailable()
                logits, = self.decoder.run(["logits"], {
                    "input_ids": np.asarray([generated], dtype=np.int64),
                    "encoder_hidden_states": hidden,
                }, options)
                token = int(np.argmax(logits[0, -1]))
                if token == START_END_TOKEN:
                    break
                generated.append(token)
            value = self.tokenizer.decode(generated[1:], skip_special_tokens=True)
        except Exception:
            raise CaptionUnavailable() from None
        finally:
            timer.cancel()
        description = " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", value).split())
        return description[:MAX_DESCRIPTION].strip() or None
