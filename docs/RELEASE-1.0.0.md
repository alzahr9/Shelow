# Shelow 1.0.0 — portable (slim)

Windows x64 portable build. Unzip anywhere and run `Shelow.exe`; the `data\` folder next to it
holds notes, transcripts and settings.

This is the **slim** build (232 MB): it ships whisper.cpp and llama.cpp plus the two smallest
whisper models, but **no language model**. Pick one of these on first launch:

- **Cloud** — add a Groq or Google AI Studio key in Settings → Notes and summaries (fastest; answers
  in well under a second).
- **Local** — Settings → Local models → download Qwen2.5 3B (~2 GB) for fully offline answers; the
  first load on CPU takes ~20-30 s, later answers ~2-4 s.

Transcription works offline out of the box (Whisper base.en, ~60 MB is bundled in the slim build as
well; the full build adds small.en and distil-small.en).

## What's inside

- Live copilot: mic + system audio, question detection, streamed answers, caption overlay
- Meeting notes: summary, decisions, action items, open questions
- Chat over the transcript, transcript editing, speaker rename, EN↔ES translation
- Notepad, recipes, global hotkeys, five themes, six interface languages
- Local SQLite database, FTS5 search, Markdown/text/SRT/VTT export

## Known limits

- Windows only; no installer is shipped — copy the folder where you want it.
- Cloud engines send transcript text to that provider; local engines keep everything on the machine.
- The exe is unsigned, so SmartScreen shows the blue "Windows protected your PC" prompt: Choose
  *More info* → *Run anyway*.
- Model downloads use Hugging Face; if the network blocks it, drop `.gguf` / `.bin` files in via
  Settings → Local models → file picker.
