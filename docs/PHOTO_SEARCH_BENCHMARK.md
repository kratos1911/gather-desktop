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

The next integration milestone is to let a photo without text pass the
import path, produce versioned visual metadata in the background worker,
and attach it to the owned Library response. Thumbnail rendering and
session invalidation need their own desktop checks.
