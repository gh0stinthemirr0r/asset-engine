# Release research and design decisions

Scope covers local, model-driven creation across still images, video, music, effects and narration. These are workflow references. Asset Engine keeps its own React, Tauri, SQLite and Python implementation. The release notes linked below are the basis for the product decisions. They provide no benchmark for output quality in this app.

## InvokeAI

- [6.13.0](https://github.com/invoke-ai/InvokeAI/releases/tag/v6.13.0) developed model sorting, install progress and prompt assistance. The catalog supports grid and list views, transfer state, category and license filters, and multiple ranking criteria. Prompt assistance in Studio uses inspectable text additions for visual style, camera movement, sound texture and pacing. There is no hidden prompt rewriting service.
- [7.0.0](https://github.com/invoke-ai/InvokeAI/releases/tag/v7.0.0) introduced a unified workspace, saved layouts, autosave, commands, updated presets and recall. Asset Engine keeps separate drafts for the five media, with model-specific presets, named prompt bookmarks, a command palette, model reset and queue recall. Drafts live on this device. A draft is separate from the output record.
- [7.0.1](https://github.com/invoke-ai/InvokeAI/releases/tag/v7.0.1) refined model-specific settings, GPU placement, memory accounting and gallery behavior. Asset Engine reads constraints from the catalog, hides unsupported sampling fields and validates memory before submission and dispatch. A missing output file gets an explicit preview error.

## ComfyUI frontend

- [1.62.1](https://github.com/Comfy-Org/ComfyUI_frontend/releases/tag/v1.62.1) addressed import progress reporting. Model transfers display bytes, a progress fraction and transfer state, with cancel and retry controls.
- [1.62.2](https://github.com/Comfy-Org/ComfyUI_frontend/releases/tag/v1.62.2) included tests for media preview routing. Asset Engine uses a shared channel mapping to keep voice, effects and music apart throughout the editor and gallery, even though all three use the same audio storage schema.
- [1.62.3](https://github.com/Comfy-Org/ComfyUI_frontend/releases/tag/v1.62.3) includes preview infrastructure work. A separate browser adapter allows interaction testing without a CUDA runtime or a model download. The browser identifies simulated output.
- [1.62.4](https://github.com/Comfy-Org/ComfyUI_frontend/releases/tag/v1.62.4) included search and compatibility changes. A reusable catalog index combines names, model families, speakers, languages, repository IDs and strengths. The studio fills in missing draft fields and retains the original settings and database locations.

## ACE-Step 1.5

- [0.1.6](https://github.com/ACE-Music/ACE-Step-1.5/releases/tag/v0.1.6) described XL variants and memory checks. Estimates distinguish total weight size, available GPU budget and host RAM. The profile picker applies a ceiling before the display reserve.
- [0.1.7](https://github.com/ACE-Music/ACE-Step-1.5/releases/tag/v0.1.7) addressed source media handling in audio edits. Cover and repaint require a source in Studio, and range validation still runs in Rust.
- [0.1.8](https://github.com/ACE-Music/ACE-Step-1.5/releases/tag/v0.1.8) explored text-directed edits and low-memory fixes. The existing song editor supports per-section direction and regeneration on compatible models. Asset Engine uses the adapters described in the [model guide](MODELS.md). Upstream sampler, VAE and editing features are not implied by the research.

## A controlled comparison across media

The **Variations** dialog takes a single request, changes one supported value and fixes the remaining inputs. Each trial gets a fresh estimate before submission. Choose two results in **Library** and use **Compare** to inspect parameter differences. Still images support a movable wipe. Audio and video can be auditioned in place. Recall carries the selected seed back to Studio.

Three numbers answer different questions. Download size estimates disk transfer. Weight size totals model components. The job planner forecasts the peak at a particular resolution, duration and memory strategy. The comparison view also uses completed job records when they exist. Jobs can have different inputs and cache states, so compare like-for-like runs before drawing speed conclusions.

## Verification of version 2.0.0

The release build passed 74 Rust tests, 39 Python worker tests and 13 frontend tests. The [production frontend test](../tests/studio.mjs) exercised all five workspaces in a simulated browser session. The two additional inference checks below ran against local checkpoints. The [Windows packaging check](../tests/windows-bundles.ps1) compared 25 staged worker files to their source hashes, checked the generated NSIS file list and read the MSI file names and sizes. The two installers are unsigned. Installation and upgrades on a clean Windows host remain untested.

## Validation limits

- The catalog contains 41 configurations. New repository entries have pinned revisions. Model cards and selected weight metadata inform the catalog, and the publisher's license controls actual use.
- The desktop smoke test used locally available FLUX.2 klein 4B weights at 256 × 256, four steps, model offload, a 12 GiB allocator cap and an RTX 4090 Laptop GPU with 16 GB. The worker wrote an RGB PNG, thumbnail and parameters. Peak reserved GPU memory was approximately 7.84 GiB. This is a single small test.
- The [narration sample](narration.wav) was generated on CPU with the pinned Kokoro 82M ONNX checkpoint and Heart voice. All 28 speaker IDs were present. The same two sentences took 4.172 seconds of playback at 1× and 2.852 seconds at 1.4×. Both runs produced non-silent 24 kHz mono WAVs and waveform thumbnails.
- The automated checks cover routing, validation, simulated media, ranking and memory planning. Full inference and performance qualification for every combination of model, driver, GPU and profile remains a separate hardware test.
- Browser sessions use simulated telemetry and procedural media. Compare rendering quality in the desktop app with simulation disabled.

## Repeating the inference checks

The [opt-in tests](../worker/tests/live_inference.py) start the real worker in a child process using the same Python interpreter as pytest. Run them from the project root with pytest and the relevant inference dependencies available. Each selected test needs an existing snapshot directory. The child runs with Hugging Face offline mode enabled. It writes to pytest's temporary directory and leaves the studio queue and library alone.

Set either or both paths, substituting your own snapshot directories. Unset paths are skipped. The FLUX test checks for a CUDA device with at least 12 GiB and uses model offloading. Allow enough host RAM for its weights.

```powershell
$env:AE_KOKORO = 'D:\Models\Kokoro'
$env:AE_KLEIN = 'D:\Models\FLUX.2-klein-4B'
python -m pytest worker/tests/live_inference.py -qs
```

The CPU check verifies that two speaking speeds produce different lengths, validates the WAV header and checks for a non-silent waveform. The GPU check verifies the PNG dimensions, mode, variation in pixel values and embedded seed. Both check the thumbnail and report timing from the worker. The default test suite runs separately without either model.

## Regression checks

1. Select an 8 GB profile, then a profile larger than the installed GPU. Verify that the plan uses the smaller physical or configured capacity and subtracts reserve.
2. Choose a short visual prompt, compare two step counts, then verify the same seed and different counts in Library. Check the wipe and recall each result.
3. Type a script, choose a different speaker, and switch through Music and Sound FX. Return to Voice and verify the draft. Try a script above the model's limit.
4. Try an image-only video model with no start frame, and a repaint with no audio. The editor should identify the required input before rendering.
5. Check a model with a fixed schedule. Unsupported guidance or step controls should be absent. Check the advanced strategy list against its allowed offload levels.
6. Queue two short jobs while paused. Resume, cancel, retry, then restart the app and check persisted job and asset history. Test model cancellation with a noncritical download and verify that only completed snapshots are marked installed.
