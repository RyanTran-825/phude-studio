<div align="center">

<img src="build/icon.png" width="96" alt="PhuDe Studio icon">

# PhuDe Studio

**A Windows desktop studio for translating, timing and exporting movie subtitles, with AI that remembers the characters.**

[![Release](https://img.shields.io/github/v/release/RyanTran-825/phude-studio)](https://github.com/RyanTran-825/phude-studio/releases/latest)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2B%20x64-blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

English | [Tiếng Việt](README.vi.md)

[Download](https://github.com/RyanTran-825/phude-studio/releases/latest) | [Detailed guide (Vietnamese)](docs/guide.vi.md)

</div>

![Editor](docs/editor.en.png)

## Why

Vietnamese has no neutral "I" and "you". The right words depend on who is speaking to whom, so line-by-line machine translation changes a character's voice from one scene to the next. PhuDe Studio keeps a table of characters and how each pair addresses each other, works out who speaks each line, and feeds only the relevant part to the translator.

## Features

| | |
|---|---|
| **Subtitles** | Read SRT, VTT and ASS, or the tracks inside an MKV. Join split files and fix offset or drift. |
| **Speech to text** | Create subtitles from audio, fully offline. English gets a second pass with another model, and disagreements are flagged for review. |
| **Translation** | Google Translate, the Gemini API, or an AI app you already use through MCP. Literal, natural or funny style, with an automatic polishing pass. |
| **Character memory** | Names, pronouns, recurring terms, your own corrections and notes carry over to every episode of a show. |
| **Several episodes** | A step-by-step queue that pauses for your review, then continues by itself. |
| **Voice-over** | AI voices matched to the timing, with the original audio lowered underneath. |
| **Export** | Burned in exactly as previewed, or switchable subtitles with the picture untouched. |

The interface is available in English and Vietnamese.

## Getting started

1. Download `PhuDe-Studio-Setup-x.y.z.exe` from [Releases](https://github.com/RyanTran-825/phude-studio/releases/latest) and run it. The installer is not code-signed, so Windows SmartScreen may ask: choose **More info**, then **Run anyway**.
2. **Open › Video**, then load the original subtitles or create them from the audio.
3. Pick an engine in the **Translate** tab and translate.
4. Review, adjust the style, and choose **Export video**.

The app checks GitHub for new versions and updates itself.

## Working on several episodes

![Episode queue](docs/episodes.en.png)

**Open › Several episodes** takes a whole set through these steps:

```mermaid
flowchart LR
  A[Get original<br/>subtitles] --> B{{Review}} --> C[Identify<br/>speakers] --> D{{Review<br/>characters}} --> E[Translate] --> F{{Review}} --> G[Export]
```

A chime and a notification tell you when it is your turn. Approving the last episode starts the next step. Any review step can be skipped. Projects and exported videos go to folders you choose, and the queue survives a restart.

## Translating with your own AI app

PhuDe Studio is an [MCP](https://modelcontextprotocol.io) server. Antigravity, Claude, ChatGPT, Cursor or any MCP client can take lines from the open project, translate them and write them back. No API key is needed; usage counts toward that app's own plan.

```mermaid
flowchart LR
  A["AI app"] -- "MCP over stdio" --> B["Bridge"]
  B -- "named pipe + token" --> C["Electron main"]
  C -- IPC --> D["Open project"]
  D --> E["Line breaking and timing"]
  D --> F["Character table, terms,<br/>corrections, notes"]
  F -. "sent with each batch" .-> A
```

- **Few round trips.** Saving a batch returns the next one.
- **Instructions do not fade.** Each batch repeats the style, pronouns and terms it needs, with the full guide every sixth batch.
- **Checked before polishing.** A linter flags stiff phrasing, wrong pronouns, wrong terms and lines too long to read.
- **Your edits win.** Lines you changed are never overwritten.
- **Contained.** No network port is opened and no AI account is touched. Tools reach only the open subtitles, the character table and stills from the video.

Connect an app from **Translate › Your AI app**. The matching [skill](skills/phude-studio/SKILL.md) is installed for apps that support it.

## Privacy

Speech recognition, editing and export run on your computer. Text leaves it only for the translation or voice service you choose. If you let Gemini identify speakers from picture and sound, a reduced copy of the video (up to 360p, 2 frames per second, with audio) and the character samples are sent with your own API key. You can turn that off.

Google Translate and Microsoft Edge voices are used through unofficial endpoints and may change or be limited at any time.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev     # live reload
npm start       # build and run
npm test        # unit tests
npm run dist    # build the installer into release/
```

```
src/core/     Pure logic with unit tests: parsing, timing, line breaking, alignment,
              character table, translation linter, agent protocol, episode queue
src/ui/       React interface
electron/     ffmpeg, translation, speech, voices, MCP bridge, updater
skills/       Skill for external AI apps
tests/        *.test.ts (unit) and *.mjs (the real app driven by Playwright)
```

Built with Electron, React, TypeScript, Vite, ffmpeg, sherpa-onnx and the official MCP SDK. Preview and export share one drawing function (`src/core/draw.ts`), so what you see is what gets burned in.

## License

Source code: [MIT](LICENSE). The installer bundles ffmpeg and ffprobe (GPL) as separate programs, plus sherpa-onnx (Apache 2.0), ONNX Runtime and Silero VAD (MIT). Speech models are downloaded on demand: NVIDIA Parakeet TDT 0.6B v3 (CC BY 4.0), Cohere Transcribe, Vietnamese Zipformer and Qwen3-ASR (Apache 2.0).

Made by [Trần Nhã Phương](https://github.com/RyanTran-825), with Dino.
