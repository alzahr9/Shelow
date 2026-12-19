<p align="center"><img src="docs/icon.png" alt="Shelow" width="132"></p>

# Shelow

A Windows meeting copilot that sits beside you on a call: it listens to both sides, takes
structured notes, and drafts the reply you should say when a question lands on you.

Runs entirely on the machine by default — transcription with bundled whisper.cpp, answers and
notes with a bundled llama.cpp model — and can point at Groq, Gemini, Ollama or any
OpenAI-compatible endpoint when you want a bigger brain.

![Live copilot](docs/screenshots/live-copilot.png)

## Download

**Latest: [Shelow 1.2.1 — Windows portable (slim, 330 MB)](https://github.com/alzahr9/Shelow/releases/latest)** — unzip, run
`Shelow.exe`. The slim build bundles Whisper tiny + base (multilingual) for on-device transcription;
pick a local LLM or a cloud engine in Settings → Notes and summaries. The full portable build with
the bundled 3B model is 3–4 GB — build it from source (`node scripts/package.mjs`, below).

## What's new

- **Spoken language selector** — Settings → Transcription → Spoken language: English, Spanish,
  **English + Spanish**, Auto — then 26 more languages. The old free-text box accepted values
  Whisper never understood ("English Spanish"); anything unknown now means Auto.
- **English + Spanish only** — bilingual mode detects each chunk but accepts only English or
  Spanish; anything else is re-transcribed in whichever of the two scored higher.
- **Multilingual-first models** — Whisper tiny / base multilingual are the default and bundled in
  the slim build; the larger multilingual models (small, q8, medium, large-v3-turbo, large-v3)
  come first in Local models, before the English-only ones.
- **Fix (1.1.2)** — Instant mode no longer swaps a multilingual Whisper model for the English-only
  tiny (that produced `[BLANK_AUDIO]` on Spanish audio); repackaging keeps user-downloaded models.

## What it does

- **Listens to both sides.** Microphone plus system loopback audio, so the other person's voice is
  transcribed too. Voice-activity detection, chunked streaming transcription, separate speaker labels
  (`You` / `Them`).
- **Live answers.** When a question appears in the other person's stream, Shelow drafts a short,
  first-person reply you can say out loud, with your role, résumé or background notes as grounding.
  Answers stream into the Live view and into a floating overlay you can put next to the call.
- **Notes after the call.** Summary, decisions, action items and open questions, grounded in the
  transcript only.
- **Ask the meeting.** Post-call chat over the transcript: "what did we decide?", "draft a follow-up
  email", "what was left unresolved?".
- **Transcript tools.** Edit lines, rename speakers, translate the transcript and the notes between
  English and Spanish, export Markdown / text / SRT / VTT.
- **Notepad and recipes.** A scratchpad not tied to a meeting, plus reusable prompts run against a note.
- **Small niceties.** Global hotkeys, five themes (Black, Wolf, Dusk, Slate, Sand), six interface
  languages, captions widget that can hide itself from screen shares and recordings.

| Notes | Models | Overlay |
| --- | --- | --- |
| ![Notes](docs/screenshots/notes.png) | ![Models](docs/screenshots/models.png) | ![Overlay](docs/screenshots/overlay.png) |

## Requirements

- Windows 10 or 11, x64
- Node.js 20 or newer, for development
- 8 GB RAM minimum, 16 GB comfortable (the bundled 3B model plus whisper servers)
- Optional: a cloud API key (Groq or Google AI Studio) if you prefer not to run a local model

## Run from source

```powershell
cd app
npm install
npm run build      # compiles main, preload and renderer into app/out
npm start          # launches Electron against app/out
```

`npm run check` type-checks only, which is the fastest loop while editing.

## Package a portable build

```powershell
cd app
node scripts/build.mjs
node scripts/package.mjs          # full build: offline models included (~3–4 GB)
node scripts/package.mjs --slim   # slim build: ~0.53 GB — Whisper tiny + base (multilingual), no LLM
```

Output goes to `dist/Shelow` (or `dist/Shelow-slim`) next to the repository. Set
`GC_DELIVER_DIR` to write somewhere else.

The packager assembles the folder by hand: it renames the Electron binary, copies the compiled app,
the native SQLite driver and the offline runtimes, then stamps the icon and version into the exe.

### Offline runtimes

Packaging copies binaries and models from `_tools/dl` at the repository root (git-ignored):

```
_tools/dl/
  whisper-runtime/           whisper.cpp server build
  llama-runtime/             llama.cpp server build
  ggml-tiny-q5_1.bin         ~32 MB   multilingual (bundled in slim)
  ggml-base-q5_1.bin         ~57 MB   multilingual, default (bundled in slim)
  ggml-tiny.en-q5_1.bin      ~32 MB
  ggml-base.en-q5_1.bin      ~60 MB
  ggml-small.en-q5_1.bin     ~181 MB
  ggml-distil-small.en.bin   ~321 MB
  qwen2.5-3b-instruct-q4_k_m.gguf  ~2.0 GB
```

Missing files are skipped with a warning, so you can build without them and let the app fetch a
model later from **Settings → Local models**, or run on a cloud key.

## How it works

```
mic + system loopback
        │  AudioWorklet, 16 kHz mono, 100 ms buffers
        ▼
      VAD ── silence/speech segmentation ──► whisper.cpp server (HTTP) ──► transcript rows
                                                          │
                                     question detection on the "Them" stream
                                                          ▼
                                       prompt (persona + résumé + last lines)
                                                          ▼
                     llama.cpp server / Groq / Gemini / Ollama / custom endpoint
                                                          ▼
                                  Live view card + caption overlay (streamed)
```

- `app/src/main/audio/capture.ts` — microphone and loopback capture, resampling
- `app/src/main/audio/pipeline.ts` — segmentation, partial/final transcription, latency profiles
- `app/src/main/ai/live.ts` — question detection and the live answer loop
- `app/src/main/db.ts` — SQLite (better-sqlite3) with FTS5 search
- `app/src/renderer/` — Preact + htm views, no bundler

## Privacy

Audio is processed locally by default. Nothing leaves the machine unless you choose a cloud engine
in Settings, in which case the transcript text goes to that provider. Notes, transcripts and answers
live in `data/shelow.db` next to the executable in portable mode (or in the app's user-data folder
when installed).

## Support Shelow

Shelow is a one-person project. If it saves you time:

[![One-time $5](https://img.shields.io/badge/Patreon-One--time%20%E2%80%94%20%245-FF424D?logo=patreon&logoColor=white)](https://www.patreon.com/alzahr/posts/shelow-supporter-178531920)
[![One-time $7](https://img.shields.io/badge/Patreon-One--time%20%E2%80%94%20%247-FF424D?logo=patreon&logoColor=white)](https://www.patreon.com/alzahr/posts/shelow-supporter-178532009)
[![One-time $15](https://img.shields.io/badge/Patreon-One--time%20%E2%80%94%20%2415-FF424D?logo=patreon&logoColor=white)](https://www.patreon.com/alzahr/posts/shelow-supporter-178530989)

- **One-time — pick an amount** — the Shelow Supporter Pack: the three high-resolution app icons (Shelow, Noir, Milka) and a thank-you. No subscription. Start with **[$5](https://www.patreon.com/alzahr/posts/shelow-supporter-178531920)**, or give **[$7](https://www.patreon.com/alzahr/posts/shelow-supporter-178532009)** / **[$15](https://www.patreon.com/alzahr/posts/shelow-supporter-178530989)**.
- **Monthly tiers (optional)** — *Supporter* ($3), *Patron* ($7), *Founder* ($15) — dev updates, early builds, feature votes and credits: [patreon.com/alzahr](https://www.patreon.com/alzahr).

The app has the same links under **Settings → Support Shelow** — one-time first, smallest amount first.

## License

Proprietary. © 2026 Alzahr. All rights reserved.

Bundled third-party components keep their own licenses — whisper.cpp and llama.cpp (MIT), Qwen2.5
(Apache-2.0), Electron and better-sqlite3 (MIT). See [THIRD-PARTY.md](THIRD-PARTY.md).
