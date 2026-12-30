# Model guide

The built-in [catalog](../src-tauri/catalog/models.json) describes 41 local model configurations. The 31 additions use pinned Hugging Face revisions and file filters. Their size estimates use the published sizes of the selected files. Actual disk use depends on the cache, partial downloads and filesystem support for links. Generation uses local snapshots. The installer needs a network connection, and gated repositories also require approval from the publisher and a token with read access.

On an existing installation, run **Settings → Runtime → Repair** to install the narration dependencies. The worker loads each adapter on demand. A working image runtime can still report missing packages for speech.

## Choosing a model

See the [ranked catalog](RANKINGS.md) for all configurations and a side-by-side comparison of their controls, output, weight size and download estimates.

The following starting points are editorial recommendations based on controls, architecture, licensing and intended task. Memory estimates are for planning. Batch size, frame count, resolution, workspace reserve, driver and system RAM also affect feasibility.

| Goal | Start with | Consider when quality or constraints change |
|---|---|---|
| English narration | [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) | Choose among 28 English voices and US or UK phonemization. The [Speaches ONNX export](https://huggingface.co/speaches-ai/Kokoro-82M-v1.0-ONNX) uses the CPU. |
| Single-language narration | [MMS VITS](https://huggingface.co/docs/transformers/model_doc/mms) | Each compact checkpoint provides a single voice. English, French, German, Spanish, Portuguese, Dutch, Swedish, Polish and Turkish are included. MMS is non-commercial. |
| Stereo atmosphere | [Stable Audio Open](https://huggingface.co/stabilityai/stable-audio-open-1.0) | Use up to 47 s at 44.1 kHz. Review the publisher's [commercial terms](https://stability.ai/license) before use. |
| Short effects | [AudioLDM 2](https://huggingface.co/cvssp/audioldm2) | [Large](https://huggingface.co/cvssp/audioldm2-large) has a larger denoiser. [AudioLDM Medium](https://huggingface.co/cvssp/audioldm-m-full) has a lighter encoder. These cards offer 1–10 s at 16 kHz mono in this app. |
| Instrumental cues | [MusicGen](https://huggingface.co/docs/transformers/model_doc/musicgen) | Small mono, Stereo Small or Stereo Medium produce up to 30 s at 32 kHz. [AudioLDM 2 Music](https://huggingface.co/cvssp/audioldm2-music) is a diffusion alternative for 1–10 s mono phrases. These four checkpoints are non-commercial. |
| Complete songs | [ACE-Step XL Turbo](https://huggingface.co/ACE-Step/acestep-v15-xl-turbo-diffusers) | [XL SFT](https://huggingface.co/ACE-Step/acestep-v15-xl-sft-diffusers) adds guidance and covers. [MiniMax Music 3](https://huggingface.co/MiniMaxAI/MiniMax-Music3) uses a separate language model and requires substantial host memory. |
| Quick thumbnails | [SD Turbo](https://huggingface.co/stabilityai/sd-turbo) or [SDXL Turbo](https://huggingface.co/stabilityai/sdxl-turbo) | Begin at 512 × 512 with one step. Guidance remains at zero. Negative prompts have no effect on these variants. |
| Controlled stills | [SDXL Base](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | [SSD-1B](https://huggingface.co/segmind/SSD-1B) and [Vega](https://huggingface.co/segmind/Segmind-Vega) reduce denoiser memory. [SD 1.5](https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5) targets 512 px. |
| Stylized art | [DreamShaper XL](https://huggingface.co/Lykon/dreamshaper-xl-1-0) | [DreamShaper 8](https://huggingface.co/Lykon/dreamshaper-8) is the lighter SD 1.5 option. |
| Reference editing | [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) | The undistilled [Base 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4B) and [Base 9B](https://huggingface.co/black-forest-labs/FLUX.2-klein-base-9B) use 50 steps and guidance 4 by default. Check non-commercial restrictions on 9B. |
| Short video | [Wan 2.1 1.3B](https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers) | [Wan 2.2 5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B-Diffusers) handles text or an image. The larger [Wan 2.1 text](https://huggingface.co/Wan-AI/Wan2.1-T2V-14B-Diffusers) and [image](https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P-Diffusers) variants need substantial RAM. |
| Video with audio | [LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5-Diffusers) | Requires access to the gated repository. Use the smaller resolution tier when troubleshooting memory pressure. |

## Control behavior

- **Speech** uses the entire script up to 2,000 characters. The displayed duration is an estimate. Pace ranges from 0.5× to 2×. The worker splits long scripts at sentence boundaries and inserts short pauses between passages. Spell out numerals and abbreviations for MMS. [VITS](https://huggingface.co/docs/transformers/model_doc/vits) uses the seed for prosody. [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) has fixed voices and deterministic inference. A pronunciation setting controls phonemes independently of the chosen voice.
- **Sound effects** map the requested duration to [Stable Audio](https://huggingface.co/docs/diffusers/api/pipelines/stable_audio) or [AudioLDM](https://huggingface.co/docs/diffusers/api/pipelines/audioldm2) pipeline arguments, then trim or pad to the requested sample count. Use guidance above 1 for negative conditioning.
- **MusicGen** uses one autoregressive pass. The worker derives the number of tokens from the duration, codebooks and sample frame rate. Tempo and key are textual guidance. For lyrics, section edits and time signatures, use ACE-Step.
- **WAV, FLAC and MP3** exports use the existing audio pipeline and waveform thumbnails. Simulation renders synthetic placeholders to exercise the job queue and file export. It does not synthesize intelligible speech.
- **VRAM** caps apply to the PyTorch CUDA allocator. Driver allocations, other processes and host memory remain separate. Changing the budget invalidates the worker's model cache. [Wan](https://huggingface.co/docs/diffusers/api/pipelines/wan) can stream large weights from RAM. Offload increases latency. Use the smallest resolution and short clips to validate a new model before a long batch.

## Operational checks

1. Run the runtime diagnostic and check CUDA, FFmpeg, Transformers and Diffusers. The report lists detected pipelines. An older runtime can lack a recently added class.
2. Confirm the selected model's license and revision in the catalog. Download from **Models**. For access errors, verify account approval, token read scope and available disk space. The model card remains authoritative for usage terms.
3. Start with a single short take, a fixed seed and the smallest tier. Confirm the actual duration, sample rate, channel count or image size in the exported file. Compare the measured GPU peak with the plan.
4. If inference fails, review worker errors and retry a smaller resolution or a lower-memory model. A memory profile sets a ceiling and cannot create additional physical VRAM.
5. Run `python -m pytest worker/tests -q` in an isolated test environment with pytest, NumPy, Pillow and imageio-ffmpeg installed. The tests cover routing, API arguments, synthetic renders, cancellation, metadata and exports. Validating inference quality requires the corresponding local model weights.
