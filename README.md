# Asset Engine

Create **images, video, music, sound effects and narration** on your Windows PC. Choose from **41 local model configurations**, check a job’s estimated memory before you run it, and compare the results without losing your settings.

**[Download for Windows x64](https://github.com/gh0stinthemirr0r/asset-engine/releases/latest)** · [Model guide](docs/MODELS.md) · [Rankings](docs/RANKINGS.md) · [Narration sample](docs/narration.wav) · [Release research and tests](docs/RESEARCH.md)

![Image Studio with an example scene, prompt, model selection, generation controls and the VRAM estimate](docs/studio.png)

*The screenshots show the browser preview with sample artwork and simulated hardware readings. The desktop app runs installed models locally.*

## Download for Windows

Choose one package from [version 2.0.0](https://github.com/gh0stinthemirr0r/asset-engine/releases/tag/v2.0.0). Each includes the desktop app and Python worker. The inference runtime and model weights download separately.

| Windows x64 package | How to use it |
| --- | --- |
| [Setup EXE](https://github.com/gh0stinthemirr0r/asset-engine/releases/download/v2.0.0/Asset-Engine_2.0.0_x64-setup.exe) | Recommended for most users. Run the setup wizard. |
| [Portable ZIP](https://github.com/gh0stinthemirr0r/asset-engine/releases/download/v2.0.0/Asset-Engine_2.0.0_x64-portable.zip) | Extract the entire archive, keep the `worker` folder next to `asset-engine.exe`, and launch the executable. |
| [MSI](https://github.com/gh0stinthemirr0r/asset-engine/releases/download/v2.0.0/Asset-Engine_2.0.0_x64_en-US.msi) | Use Windows Installer for a managed installation. |

The packages are **unsigned**. Check the downloaded file against [SHA256SUMS.txt](https://github.com/gh0stinthemirr0r/asset-engine/releases/download/v2.0.0/SHA256SUMS.txt) with PowerShell. The portable app shares [user data and caches](#memory-and-reliability) with an installed copy. Close one before opening the other.

```powershell
Get-FileHash -Algorithm SHA256 .\Asset-Engine_2.0.0_x64-portable.zip
```

### First run

- Use 64-bit Windows with [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). For the managed runtime, install [uv](https://docs.astral.sh/uv/) or put Python 3.10–3.12 on your PATH. Python 3.11 is preferred. [Git for Windows](https://git-scm.com/download/win) supports the default Diffusers install. The runtime can fall back to PyPI.
- Most models target an NVIDIA GPU with a CUDA-compatible driver. Kokoro narration runs on the CPU. A large video model can require tens of gigabytes of RAM and disk space even with offloading.
- Connect to the internet for runtime setup and model downloads. Leave room for the runtime, model cache and outputs.

1. Open **Settings → Runtime** to install the isolated environment. On an existing installation use **Repair / update** to add Kokoro ONNX and refresh dependencies. For a custom interpreter install [the worker requirements](worker/requirements.txt), PyTorch and compatible Diffusers.
2. Open **Models**, choose a medium and inspect the download size, license and default peak estimate. For a gated model, request approval on its model card and add a read token in **Settings → Access**. The desktop uses the operating system credential store.
3. Download a model, then select **Use model**. Leave **VRAM** on **Auto** for your first job. To try a small CPU job, select **Voice → Kokoro 82M**, choose a speaker, enter a sentence and generate one take.
4. Check **Queue** for progress, errors, retries and settings. Open **Library** to favorite, rename, compare or export completed assets.

## Choose a workflow

| Studio | Entries | What you can control |
| --- | ---: | --- |
| Image | 13 | Text, reference editing where supported, quality, aspect, resolution, custom dimensions, steps, guidance, seed and batch size |
| Video | 7 | Text or starting frame, motion and camera prompts, duration, aspect, steps, guidance, chaining and supported native soundtracks |
| Music | 7 | Genre blends, instruments, mood, lyrics, language, tempo, key, meter, song structure, cover and repaint on capable models |
| Sound FX | 4 | Prompt, texture, timing, negative conditioning, steps, guidance, seed, takes and output format |
| Voice | 10 | Model, script, speaker, pronunciation, pace, punctuation and output format |

The interface adapts to the selected model. For example, Kokoro offers 28 speakers with US and UK pronunciation. Each included MMS checkpoint covers one language and one voice. The [model guide](docs/MODELS.md) describes each family, limits, sources and intended uses.

### Iterate with controlled comparisons

- Each medium has its own draft. The prompt bookmark saves text. The settings bookmark saves model parameters locally. Source files, lyrics and the active prompt stay out of the parameter preset.
- **Variations** queues two to four values for one supported parameter, one output per value. Except during a seed sweep, each trial uses the same seed. Each trial receives a separate estimate. If submission stops midway, already accepted jobs remain in Queue.
- In **Library**, select two results and choose **Compare**. Inspect differences, move the wipe slider between stills, or audition audio and video. **Recall** restores settings to Studio. Use **Queue → Recall** for a prior job, including one that failed.
- A completed image can become an image reference or video start frame. Extend a supported clip from its last frame. Use a generated audio result to score a video. The desktop writes a new file.
- **Music → Song builder** provides section templates, per-section lyrics, genre blends, tempo and meter changes, arrangement suggestions and an editable timeline. Supported models can regenerate directed sections with a repaint pass. Each additional pass costs time. Instrumental-only models expose simpler track controls.

![Song builder with an eight-section arrangement, tempo changes, per-section direction and generation settings](docs/song-builder.png)

### Model rankings

Choose a ranking in **Models**. Ranks are calculated independently for each medium before filtering. Compare up to three model configurations. The view distinguishes estimated weights, transfer sizes, default job memory and completed-job timings where available.

![Three image models compared by controls, output, VRAM, download size and license](docs/model-comparison.png)

| Ranking | Meaning |
| --- | --- |
| Capabilities | Count of distinct catalog tasks and controls. Ties favor more references, then larger output presets or higher sample rates. |
| Lowest weight size | Sum of estimated component sizes, including components that may not reside in VRAM together. |
| Fewest steps | Default generation step count. Different architectures have different cost per step. |
| Highest output | Largest preset pixel area or audio sample rate. |
| Smallest download | Estimated transfer size before local cache savings. |

These are transparent selection criteria. They do not establish perceptual quality, legal clearance or universal speed. Review the publisher's current license for your intended use. Use a short test on your hardware to judge the relevant trade-offs.

## Memory and reliability

**Auto** uses detected GPU capacity. The picker also includes **8, 16, 20, 24, 32, 48, 64 and 80 GB**. Enter another ceiling in **Settings → Performance**. The usable budget is the smaller of physical capacity and the selected profile, less the configured reserve. With detection unavailable, the planner uses the selected profile or assumes 16 GB. An 8 GB profile does not guarantee that every model fits.

Rust estimates encoder, denoiser and decoder peaks, accounting for host memory and the adapter's supported strategies. Available options include resident weights, partial or full CPU offload, weight streaming, sequential offload, FP8 and tiled decoding. A job that exceeds estimated limits is blocked before real submission or dispatch. The worker enforces the PyTorch allocation budget. Driver and third-party allocations can still vary. For a CUDA allocation failure, automatic retry can select a leaner supported strategy.

On the desktop, a SQLite queue retains normalized requests and results. An interrupted job can be recovered at startup. Smart batching favors the loaded model. The worker supports cancellation, idle release and crash recovery. Use **Settings → Diagnostics** for logs, restart and simulation. An update preserves the application identifier, config directory and database location.

| Windows data | Default location |
| --- | --- |
| Generated files | `%USERPROFILE%\Pictures\Asset Engine\` |
| Managed environment, database, installs and logs | `%LOCALAPPDATA%\studio.assetengine.app\` |
| Settings and optional `models.override.json` | `%APPDATA%\studio.assetengine.app\` |
| Model snapshots | Hugging Face cache or custom model directory |

Outputs and database records can include prompts, source paths and parameters. Review metadata before sharing files. For a managed deployment, review code signing, model licenses, dependency versions, access controls, storage policy and hardware qualification before distributing the build.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+K | Find a model, workspace or command |
| Ctrl+Enter | Generate using the current controls |
| Ctrl+1 / 2 / 3 / 4 / 5 | Studio / Queue / Library / Models / Settings |
| Ctrl+I / Ctrl+M | Image / Video outside text fields |
| Escape | Close an open dialog or popover |

## Development and verification

The React editor talks to a Tauri and Rust desktop application. Rust owns the SQLite queue, resource planner and storage. A supervised Python process runs local inference. The [model catalog](src-tauri/catalog/models.json) defines tasks, controls and the files to download.

Use Node 24, Rust with the MSVC toolchain, Windows Build Tools and WebView2 for native Windows builds. The managed runtime targets Python 3.11.

```powershell
git clone https://github.com/gh0stinthemirr0r/asset-engine.git
Set-Location asset-engine
npm ci
npm run app:dev
```

For frontend development, `npm run dev` serves the **browser preview** at [localhost:1420](http://localhost:1420). It simulates the GPU, transfers and jobs. It produces procedural stills or video posters and silent WAV previews, with approximate song timing. Its queue and assets live in memory. Desktop simulation uses the Python worker for synthetic outputs. Real model inference requires the desktop app, an installed runtime and a compatible checkpoint with simulation disabled.

```powershell
npm test
npm run build
npx playwright-core install chromium
npm run test:studio
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
uv run --isolated --python 3.11 --with pytest --with numpy --with pillow --with imageio-ffmpeg --with psutil python -m pytest worker/tests -q
npm run app:build
node docs/rankings.mjs
node scripts/notices.mjs
.\scripts\package-windows.ps1
```

The packaging script runs [bundle checks](tests/windows-bundles.ps1) and produces a portable ZIP, installer copies, third-party notices and checksums in `releases/<version>/github/`. The studio test starts a local server for the production frontend and exercises all five workspaces in a headless browser. Set `CHROME_PATH` to an existing Chromium executable to skip the browser install. The [research and validation notes](docs/RESEARCH.md) include the GPU smoke test and manual regression checks.

Start with [the studio](src/views/CreateView.tsx), [request and draft state](src/store.ts), [the planner](src-tauri/src/planner.rs), [the scheduler](src-tauri/src/engine.rs) and [inference adapters](worker/asset_worker/adapters).

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Model unavailable | Check the selected runtime, model download status, available disk, gated approval and token scope. |
| Voice fails with a missing package | Repair the managed runtime or add the required dependencies to the selected interpreter. |
| Over budget | Check both host RAM and VRAM under Advanced settings. Try a smaller model, fewer pixels or a shorter clip. |
| Repeated worker crashes | Inspect the first worker error under Diagnostics. Check runtime versions and driver compatibility before restarting. |
| Browser produces silence or a poster | Launch the desktop app for real inference. Check that simulation is disabled. |

When [reporting an issue](https://github.com/gh0stinthemirr0r/asset-engine/issues), include the app version, Windows version, GPU, selected VRAM profile, model and steps to reproduce. Remove tokens, private prompts, source media and identifying file paths from logs and screenshots.

## Licensing

The [Rust application manifest](src-tauri/Cargo.toml) declares [Apache 2.0](LICENSE). See the [third-party notices](THIRD-PARTY-NOTICES.txt) for dependencies and bundled fonts. Model weights are distributed separately by their publishers. Review the model card for commercial-use restrictions and any attribution requirements.
