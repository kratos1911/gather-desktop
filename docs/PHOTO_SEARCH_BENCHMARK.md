# Photo search benchmark

The first photo-search milestone compares SigLIP 2 image-to-text retrieval
with a precomputed label index for common prefixes. A model analyzes each
image once. The prefix lookup reads the saved labels and returns fixture
IDs from memory. This measures lookup time. The Windows target is under
100 ms from keystroke to the first correct thumbnail at p95 after the
library has loaded.

The pinned model is `google/siglip2-base-patch16-224` at revision
`75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2`. Use the CPU benchmark
environment with Pillow and SentencePiece installed. Place model files
under `output/photo-search/model`. The benchmark uses the local snapshot
with network loading disabled.

```powershell
& .\output\model-benchmark\venv\Scripts\python.exe -B -m scripts.benchmark_photo_search --model output/photo-search/model --threads 4
```

The script generates car, bicycle, dog, and invoice illustrations. It
also accepts curated public reference photos in `output/photo-search/reference`
using the filenames and sources listed in the script. The report records
fixture hashes, ranking and rejection results, label precision counts, and
p50 and p95 timings in `output/photo-search/benchmark.json`.

## Local results

On 29 November 2026, an AMD Ryzen 7 4800H ran 20 queries on 15 images
with four CPU threads. The set included 12 illustrations and three public
reference photos. The COCO cat image was unavailable, so its two queries
were excluded. The verified checkpoint is about 1.5 GB. The model loaded
in 6.2 s, and encoding the corpus and building its label index took 5.5 s.

| Measure | Result |
| --- | --- |
| Precomputed label lookup p95 | 0.002 ms over 2,500 lookups |
| Warm full-phrase retrieval p95 | 85 ms |
| Correct category at rank one | 16 of 16 answerable queries |
| Common-label coverage at the 0.1 cutoff | 10 of 15 images |
| Common-label coverage at the 0.02 diagnostic cutoff | 14 of 15 images with zero false labels in this set |

The 0.1 full-phrase cutoff rejected all four absent queries and also
filtered out five valid queries. The label cutoff needs evaluation on an
independent photo set before adoption. Library loading and Windows
thumbnail rendering still need end-to-end timing.

## Library integration

The automatic worker can publish PNG and JPEG photos up to one megapixel
without readable text. `GATHER_PHOTO_MODEL_PATH` points to a verified ONNX
export of the pinned SigLIP 2 vision encoder and precomputed label scorer.
The hosted worker uses ONNX Runtime and Gather’s existing pinned Pillow
decoder. The export command is `python -m scripts.export_photo_runtime`
using the benchmark Python environment, the pinned checkpoint, and known
good fixtures. The worker stores bounded labels and a small JPEG thumbnail
under the immutable publication version.

The Library matches label prefixes from the loaded page in memory and
shows matching photos above the collection. You can open the original
from the photo preview. Existing OCR results remain available through the
search form. Sign-out clears the page, and deletion removes the thumbnail
and labels with the source version.

The native Windows WebView2 fixture achieved **2.5 ms p95** from input to
thumbnail load over 30 queries using model-generated labels and a fixture
Library response. Typing sent zero requests. The stock Windows browser
fixture measured 3.8 ms p95. This measures image load in the test renderer.
The packaged worker labeled two text-free car fixtures in 0.91–1.15 s
after a 2.30 s initialization, using one CPU and 490 MiB peak container
memory. The timings cover the visual decode and inference on that machine.
The dog reference produced a thumbnail without a label at the provisional
cutoff. Broader label validation remains open.

Gather 0.1.3 serves this opt-in runtime on the existing Mumbai API revision
`gather-library-pilot-trial-c3b4a59b`. The hosted migration’s ownership
and role grants and the signed installer were verified after deployment.
The first hosted timed worker rejected the unregistered `index_photo` stage.
The correction serves through revision `gather-library-pilot-trial-5cd2081f`.
The live generated PNG reached Ready on its first attempt and the original
matched the uploaded bytes. The hosted visual stage took 1.75 seconds.
The client benchmark above measures already published labels. The live
import check verified returned labels and thumbnails via the API.

## Pair labels

Gather 0.1.8 accepts the `two people` label at a raw score of at
least 0.0004 if it leads the vocabulary by at least 1.5× and no label
meets the ordinary cutoff. Other labels keep the original threshold.
The attached photo and Ultralytics' public two-person sample matched.
The scikit-image astronaut portrait and the existing bee, bus, dog and
illustration comparisons did not acquire a pair label. This is a small
local comparison, and the label is a model estimate.

The desktop treats explicit pair queries such as “2 men” and “two people”
as equivalent for visual label lookup. It uses the generic pair label.
Matching photo results render without a text-model call. Earlier
published photos retain the labels saved at the time of processing.
The live updater serves 0.1.8 through `gather-library-pilot-trial-665b13f1`.
The preflight found zero active or waiting staged photos. The packaged real
model passed the public pair, single-person and red-car examples. The
Windows fixture matched “2 men” with zero text search requests. No hosted
reprocessing was performed.

## Automatic image tags

Gather 0.1.14 derives tags from the currently published visual labels and
caption. When both support a term, the Library includes it alongside manually
saved tags. A single signal can produce a suggestion. For example, a caption
mentioning a cartoon can suggest **Cartoon** even when the visual model has no
cartoon label. The rules use a bounded vocabulary and make no extra model call.

Existing published images use their saved outputs. Up to four automatic tags
fit within the existing 16-tag limit, with manual tags taking priority. Removing
an automatic tag records an owner-controlled dismissal for that source. Adding
it again makes it a manual tag. The same authorization and source cleanup
apply to generated tags and dismissals.

## Generated descriptions

Gather 0.1.9 generates a short caption once per new PNG or JPEG
version. It uses the CPU ONNX conversion of
[ViT-GPT2](https://huggingface.co/Xenova/vit-gpt2-image-captioning/tree/077550ae0729f9af280c9d885ea9b0380fc8e815)
with pinned Apache-2.0 weights, file digests and a bounded generation loop.
Set `GATHER_PHOTO_CAPTION_MODEL_PATH` to the model directory on a
caption-enabled API candidate. Name the upstream quantized encoder,
non-cached decoder and tokenizer `encoder.onnx`, `decoder.onnx` and
`tokenizer.json`. Weights are kept outside Git.

Captions have a private row bound to the exact source version. The worker
keeps the first result through retries and can reserve one additional
embedding within existing metered attempts and document limits. If that
optional embedding fails, the description still participates in keyword
search and local suggestions. Preview results label generated evidence
separately. OCR keeps its original character and region offsets.

New clients use the extra preview RPC only when the API advertises this
capability. Existing clients keep the original response contract. Only
published, owned captions can be listed or searched. Cleanup cascades
through the existing version delete. Existing photos keep their published
versions.

In a four-photo local check with real caption and Qwen checkpoints, all
three tested pair phrases found just the pair. The bus phrasing matched
only the bus. The unanchored dog paraphrase missed, and the unrelated
query was empty. Generated descriptions can contain recognition errors.
The Library labels them accordingly. The existing embedding service
receives caption text only.

The visual label model and caption model ran together under the local
1 CPU/2 GiB container limit. One public pair capture used 2.84 seconds
for description generation and peaked at about 1.28 GiB across both runtimes.
This sample excludes hosted startup, database and Qwen requests.

The live revision `gather-library-pilot-trial-52b884e6` captioned a public
test photo saved through Chrome. The hosted version held a generated caption
and its vector. The Windows Library found it for “men having a conversation
in suits?” and labeled the evidence as a generated photo description.
The test source and its versions were removed after the check.

## Florence-2 caption upgrade

The local candidate uses [Florence-2 Base FT](https://huggingface.co/microsoft/Florence-2-base-ft)
through the pinned [MIT-licensed ONNX export](https://huggingface.co/onnx-community/Florence-2-base-ft/tree/e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f).
The four quantized graphs and tokenizer total approximately 277 MB. Gather
checks their digests before loading the inference sessions.

The comparison uses eleven public-reference images and synthetic Gather images.
The score counts 18 predefined visual concepts found in the actual generated
captions. Four fixtures also check explicit incorrect counts. These are
small-sample concept checks with one CPU thread on the development PC.

| Model and input side | Concepts | Median caption time | Explicit count errors |
| --- | ---: | ---: | ---: |
| Current ViT-GPT2 | 12/18 | 1.95 s | 0 |
| Florence-2 384 | 16/18 | 2.24 s | 4 |
| Florence-2 512 | 6/18 | 4.00 s | 0 |
| Florence-2 576 | 9/18 | 4.97 s | 0 |
| Florence-2 768 | 18/18 | 8.75 s | 0 |

The native 768 input is selected for its recognition quality. The optimized
Linux comparison used the existing pinned SigLIP runtime, disposable parser,
one CPU and 2 GiB. It measured 8.48 s median caption time and 1,154 MiB peak
container memory. Ten of eleven captions completed under the original 10 s
limit. A targeted retest with Florence's new 12 s limit recognized the invoice
in 10.25 s. Combined coverage was 17 of 18 concepts, with no observed count
errors. The optimized cartoon caption identified cartoon faces, while SigLIP
identified cats. Both are suggested tags in that case. A separate lazy-load
check measured a 9 ms captioner constructor and a 16.98 s first caption,
including model loading. Peak container memory was 1,132 MiB.
These results are local and hosted cold-start and throughput remain unmeasured.

Gather 0.1.15 enables Florence-2 with `GATHER_FLORENCE_CAPTION_MODEL_PATH` and lazy
initialization at the first image. New captions record the pinned model
revision through `202612200001_florence_photo_captions.sql`. Existing published
caption versions retain their recorded provenance. The worker continues to
use its bounded best-effort caption path and existing embedding model.

The evaluation script is `scripts/benchmark_vision_upgrade.py`. Download the
selected pinned files listed in `services/worker/florence_caption.py` into
`output/vision-upgrade/florence-model`. Model files are kept on D: outside Git.
Run the baseline and selected candidate in separate Python processes using the
existing benchmark environment. For example:

```powershell
& ./output/model-benchmark/venv/Scripts/python.exe -B -m scripts.benchmark_vision_upgrade --mode florence --model output/vision-upgrade/florence-model --side 768 --optimize
```

Raw captions, comparison scores and capped-container logs are stored in
`output/vision-upgrade`. The hosted rollout applies to new image processing.
Refreshing captions on previously published images requires reprocessing.

The 0.1.15 hosted check published the synthetic image on its first attempt
in 74 seconds end to end. Supabase confirmed the pinned Florence revision,
the saved caption and its embedding. Florence described two faces with eyes
and noses, while the visual classifier supplied the Cats suggestion. The
caption matched the keyword query `faces`. This result is one hosted trial.
