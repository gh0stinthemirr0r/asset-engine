# Model rankings by medium

The studio ranks 41 configurations by the number of distinct tasks and controls each exposes. Ties favor more reference images, then a larger output preset or higher sample rate. Remaining ties share a rank. Each model name links to its publisher or repository.

A specialized model can be a better fit than the highest-ranked entry. Use the [model guide](MODELS.md) to match a project to a checkpoint. Rank does not measure perceptual quality, speed or license suitability. Check the publisher’s current usage conditions.

Weights total the estimated sizes of the components. The planner estimates peak memory separately for each job. Download estimates assume an empty cache. Default steps have different costs across architectures. Output shows the largest preset or audio sample rate.

## Image

| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | [FLUX.3 Image \[klein\]](https://huggingface.co/black-forest-labs/flux-3-image-klein) | Text to image · Image editing · Up to 10 references · Seed control | 2 MP | 20.5 | 31 | 16 |
| 2 | [FLUX.2 \[klein\] 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) | Text to image · Image editing · Up to 4 references · Seed control | 4 MP | 16 | 16 | 4 |
| 2 | [FLUX.2 \[klein\] Base 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4B) | Text to image · Image editing · Up to 4 references · Seed control | 4 MP | 16 | 15.98 | 50 |
| 4 | [FLUX.2 \[klein\] 9B](https://huggingface.co/black-forest-labs/FLUX.2-klein-9B) | Text to image · Image editing · Up to 4 references · Seed control | 2 MP | 34.8 | 34.6 | 4 |
| 4 | [FLUX.2 \[klein\] Base 9B](https://huggingface.co/black-forest-labs/FLUX.2-klein-base-9B) | Text to image · Image editing · Up to 4 references · Seed control | 2 MP | 34.8 | 34.723 | 50 |
| 6 | [DreamShaper XL](https://huggingface.co/Lykon/dreamshaper-xl-1-0) | Text to image · Negative prompt · Seed control | 1.5 MP | 7.13 | 7.087 | 30 |
| 6 | [SDXL Base 1.0](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | Text to image · Negative prompt · Seed control | 1.5 MP | 7.13 | 6.941 | 30 |
| 6 | [Segmind Vega](https://huggingface.co/segmind/Segmind-Vega) | Text to image · Negative prompt · Seed control | 1.5 MP | 3.49 | 3.297 | 30 |
| 6 | [SSD-1B](https://huggingface.co/segmind/SSD-1B) | Text to image · Negative prompt · Seed control | 1.5 MP | 4.66 | 4.469 | 30 |
| 10 | [DreamShaper 8](https://huggingface.co/Lykon/dreamshaper-8) | Text to image · Negative prompt · Seed control | 0.5 MP | 2.76 | 2.742 | 30 |
| 10 | [Stable Diffusion 1.5](https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5) | Text to image · Negative prompt · Seed control | 0.5 MP | 2.76 | 2.742 | 30 |
| 12 | [SD Turbo](https://huggingface.co/stabilityai/sd-turbo) | Text to image · Seed control | 0.5 MP | 2.6 | 2.582 | 1 |
| 12 | [SDXL Turbo](https://huggingface.co/stabilityai/sdxl-turbo) | Text to image · Seed control | 0.5 MP | 7.13 | 6.941 | 1 |

## Video

| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | [LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5-Diffusers) | Text to video · Image animation · Synced audio · Clip extension · Seed control | 1080p | 64.5 | 72 | 8 |
| 2 | [Wan 2.2 I2V A14B (Q4)](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B-Diffusers) | Image animation · Clip extension · Negative prompt · Dual guidance · Seed control | 720p | 31.3 | 31.2 | 40 |
| 3 | [Wan 2.2 TI2V 5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B-Diffusers) | Text to video · Image animation · Clip extension · Negative prompt · Seed control | 720p | 22.8 | 34.4 | 40 |
| 4 | [Wan 2.1 I2V 14B](https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P-Diffusers) | Image animation · Clip extension · Negative prompt · Seed control | 480p | 45.47 | 90.098 | 50 |
| 5 | [Wan 2.2 T2V A14B (Q4)](https://huggingface.co/Wan-AI/Wan2.2-T2V-A14B-Diffusers) | Text to video · Negative prompt · Dual guidance · Seed control | 720p | 31.3 | 31.2 | 40 |
| 6 | [Wan 2.1 T2V 14B](https://huggingface.co/Wan-AI/Wan2.1-T2V-14B-Diffusers) | Text to video · Negative prompt · Seed control | 720p | 40.52 | 80.407 | 50 |
| 7 | [Wan 2.1 T2V 1.3B](https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers) | Text to video · Negative prompt · Seed control | 480p | 14.77 | 28.929 | 50 |

## Music

| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | [ACE-Step 1.5 XL SFT](https://huggingface.co/ACE-Step/acestep-v15-xl-sft-diffusers) | Text to music · Covers · Section repaint · Stereo · Lyrics · Tempo, key & meter · Flow shift · Guidance window · Seed control | 48 kHz | 11.6 | 11.5 | 50 |
| 2 | [ACE-Step 1.5 XL Turbo](https://huggingface.co/ACE-Step/acestep-v15-xl-turbo-diffusers) | Text to music · Section repaint · Stereo · Lyrics · Tempo, key & meter · Flow shift · Seed control | 48 kHz | 11.15 | 11.1 | 8 |
| 3 | [MiniMax Music 3](https://huggingface.co/MiniMaxAI/MiniMax-Music3) | Text to music · Stereo · Lyrics · Seed control | 32 kHz | 23.72 | 28.6 | 30 |
| 4 | [MusicGen Stereo Medium](https://huggingface.co/facebook/musicgen-stereo-medium) | Text to music · Stereo · Seed control | 32 kHz | 4.1 | 4.075 | 1 |
| 4 | [MusicGen Stereo Small](https://huggingface.co/facebook/musicgen-stereo-small) | Text to music · Stereo · Seed control | 32 kHz | 1.23 | 1.219 | 1 |
| 6 | [AudioLDM 2 Music](https://huggingface.co/cvssp/audioldm2-music) | Text to music · Negative prompt · Seed control | 16 kHz | 2.28 | 4.481 | 100 |
| 7 | [MusicGen Small](https://huggingface.co/facebook/musicgen-small) | Text to music · Seed control | 32 kHz | 1.23 | 2.368 | 1 |

## Sound effects

| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | [Stable Audio Open 1.0](https://huggingface.co/stabilityai/stable-audio-open-1.0) | Text to sound · Stereo · Negative prompt · Seed control | 44.1 kHz | 2.71 | 5.296 | 100 |
| 2 | [AudioLDM 2](https://huggingface.co/cvssp/audioldm2) | Text to sound · Negative prompt · Seed control | 16 kHz | 2.28 | 4.481 | 100 |
| 2 | [AudioLDM 2 Large](https://huggingface.co/cvssp/audioldm2-large) | Text to sound · Negative prompt · Seed control | 16 kHz | 3.02 | 5.965 | 100 |
| 2 | [AudioLDM Medium](https://huggingface.co/cvssp/audioldm-m-full) | Text to sound · Negative prompt · Seed control | 16 kHz | 1.34 | 2.611 | 100 |

## Voice

| Rank | Model | Strengths | Output | Weights (GB) | Download (GB) | Steps |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | [Kokoro 82M](https://huggingface.co/speaches-ai/Kokoro-82M-v1.0-ONNX) | Text to speech · 2 locales · 28 voices | 24 kHz | 0.35 | 0.354 | 1 |
| 2 | [MMS · Dutch](https://huggingface.co/facebook/mms-tts-nld) | Text to speech · Dutch · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · English](https://huggingface.co/facebook/mms-tts-eng) | Text to speech · English · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · French](https://huggingface.co/facebook/mms-tts-fra) | Text to speech · French · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · German](https://huggingface.co/facebook/mms-tts-deu) | Text to speech · German · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · Polish](https://huggingface.co/facebook/mms-tts-pol) | Text to speech · Polish · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · Portuguese](https://huggingface.co/facebook/mms-tts-por) | Text to speech · Portuguese · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · Spanish](https://huggingface.co/facebook/mms-tts-spa) | Text to speech · Spanish · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · Swedish](https://huggingface.co/facebook/mms-tts-swe) | Text to speech · Swedish · Seed control | 16 kHz | 0.16 | 0.145 | 1 |
| 2 | [MMS · Turkish](https://huggingface.co/facebook/mms-tts-tur) | Text to speech · Turkish · Seed control | 16 kHz | 0.16 | 0.145 | 1 |

Generated from the [catalog](../src-tauri/catalog/models.json) using the [same ranking logic as Studio](../src/lib/rankings.ts). Run `node docs/rankings.mjs` after editing the catalog.
