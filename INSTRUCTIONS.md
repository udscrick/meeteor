# AI Meeting Assistant — Instructions & Plan of Action

## What This Project Does

A fully autonomous bot that joins your Google Meet calls, records audio entirely within the browser (no system audio changes), transcribes speech locally using MLX Whisper (Apple Silicon), diarizes speakers using pyannote.audio, and generates structured summaries + action items using Ollama/Gemma — all running locally on your Mac, no cloud services required.

---

## Target Architecture

```
You share Meet link via API or CLI
        ↓
  bot/meet_bot.py  (Playwright + Chromium)
  → Joins Google Meet headlessly with a dedicated bot account
  → Injects audio_capture.js into the page
  → Intercepts WebRTC audio streams (no BlackHole, no system audio changes)
        ↓
  Audio chunks (WebM/Opus) via WebSocket
        ↓
  backend/main.py  (FastAPI on localhost:8000)
  → Saves audio to recordings/
  → MLX Whisper transcribes with word-level timestamps
  → pyannote.audio assigns speaker labels
  → Ollama/Gemma3 generates structured JSON: summary + action items + decisions
        ↓
  Dashboard  (http://localhost:8000)
  → Transcript with Speaker 1 / Speaker 2 colored labels
  → Action items list
  → Search across all meetings
  → "Join & Record" form to trigger bot
```

---

## Current State (as of April 2026)

| Component | Status |
|-----------|--------|
| Chrome extension (tab capture) | Working |
| FastAPI WebSocket receiver | Working |
| MLX Whisper transcription | Working |
| Ollama summarization (freeform) | Working, needs improvement |
| Basic dashboard | Working, needs enhancement |
| Playwright bot | **Not yet built** |
| Speaker diarization | **Not yet built** |
| Structured output (action items) | **Not yet built** |

---

## Implementation Phases

### Phase 1 — Playwright Meet Bot

**Goal**: Bot joins Google Meet autonomously, streams audio to existing backend.

#### Prerequisites

1. Create a **dedicated Google account** for the bot (e.g. `yourname-bot@gmail.com`)
2. Install dependencies:
   ```bash
   pip install playwright python-dotenv
   playwright install chromium
   ```
3. Copy `bot/.env.example` to `bot/.env` and fill in credentials

#### Audio Capture — JavaScript Injection (no BlackHole, no system changes)

Google Meet plays remote participants through `<audio>` HTML elements backed by WebRTC streams. The bot injects a script before the page loads that:

1. Patches `HTMLMediaElement.prototype.play` — intercepts every audio element Meet creates
2. Pipes all remote participant streams into a single `AudioContext` destination node
3. Starts a `MediaRecorder` (WebM/Opus, 1-second chunks) — identical format to the existing extension
4. Streams chunks via WebSocket to `ws://localhost:8000/record`

No changes to macOS sound settings. The bot account's camera and mic are disabled before joining.

#### New Files

| File | Purpose |
|------|---------|
| `bot/auth_setup.py` | One-time: launch headed browser, log in to Google, save session cookies |
| `bot/meet_bot.py` | Core bot: join meeting, inject audio capture, detect meeting end |
| `bot/audio_capture.js` | Injected JS: WebRTC audio interception + MediaRecorder + WebSocket streaming |
| `bot/.env.example` | Credential template |

#### Modified Files

| File | Change |
|------|--------|
| `backend/main.py` | Add `POST /start-meeting` endpoint that spawns the bot subprocess |
| `backend/requirements.txt` | Add `playwright`, `python-dotenv` |

#### How to use

```bash
# One-time setup: save Google session
python bot/auth_setup.py

# Join a meeting
python bot/meet_bot.py "https://meet.google.com/xxx-xxxx-xxx"

# Or trigger via API
curl -X POST http://localhost:8000/start-meeting \
  -H "Content-Type: application/json" \
  -d '{"meet_url": "https://meet.google.com/xxx-xxxx-xxx"}'
```

---

### Phase 2 — Speaker Diarization

**Goal**: Label transcript segments with "Speaker 1", "Speaker 2", etc.

#### Library: `pyannote.audio` 3.x

- Runs locally on Apple Silicon (MPS backend)
- Post-processes the saved `.webm` file after recording ends
- Requires a free HuggingFace token for one-time model download

#### Setup

```bash
pip install pyannote.audio torch
# Add HF_TOKEN=hf_xxx to bot/.env
```

Accept the model license at:
- `https://huggingface.co/pyannote/speaker-diarization-3.1`
- `https://huggingface.co/pyannote/segmentation-3.0`

#### New Pipeline in `backend/main.py`

```
audio file (.webm)
  → convert to WAV  (pydub)
  → mlx_whisper.transcribe(word_timestamps=True)  → word-level segments
  → pyannote diarization  → speaker time ranges
  → merge: assign speaker label to each Whisper segment
  → structured transcript: [{speaker, start, end, text}, ...]
  → Ollama summary with full speaker-labeled transcript
```

#### New `meetings.json` Schema

```json
{
  "id": "20260418_143022",
  "date": "2026-04-18T14:30:22",
  "audio_file": "recordings/20260418_143022.webm",
  "duration_seconds": 3600,
  "speakers_detected": 3,
  "segments": [
    {"speaker": "Speaker 1", "start": 0.0, "end": 5.2, "text": "Let's get started."},
    {"speaker": "Speaker 2", "start": 5.5, "end": 12.1, "text": "Sure, let me share my screen."}
  ],
  "transcript": "Speaker 1: Let's get started...",
  "summary": "The team discussed Q2 roadmap and deployment timelines.",
  "action_items": [
    {"task": "Send updated report", "owner": "Speaker 1", "due": "Friday"},
    {"task": "Review PRs by EOD", "owner": "Speaker 2", "due": "Today"}
  ],
  "key_decisions": ["Adopted blue-green deployment strategy"],
  "topics": ["Q2 roadmap", "deployment", "code review"]
}
```

---

### Phase 3 — Structured AI Output

**Goal**: Replace freeform summary string with structured JSON from Ollama.

#### Recommended Models (in `backend/main.py`)

- `gemma3:12b` — good instruction following, runs well on Apple Silicon
- `llama3.1:8b` — more reliable JSON output, slightly faster

```bash
ollama pull gemma3:12b
# or
ollama pull llama3.1:8b
```

#### Improved Prompt

```python
SUMMARY_PROMPT = """
You are a meeting assistant. Given this transcript with speaker labels, return a JSON object with these exact keys:
- "summary": string, 3-5 sentences covering what was discussed
- "action_items": array of {"task": string, "owner": string, "due_date": string}
- "key_decisions": array of strings
- "topics": array of strings

Return only valid JSON. No markdown, no explanation.

Transcript:
{transcript}
"""
```

Add `"format": "json"` to the Ollama API call to enforce JSON output.

---

### Phase 4 — Dashboard Enhancement

**Goal**: Surface speaker labels, action items, and search in the existing UI.

#### Changes to `backend/templates/index.html`

- **Meeting cards**: show duration, speaker count, action item count as chips
- **Transcript view**: each segment rendered with a colored `Speaker N` badge
- **Action items panel**: card showing tasks, owner, due date with visual checkboxes
- **Search bar**: client-side JS that filters by meeting title, date, transcript text
- **Bot trigger form**: paste a Meet URL → click "Join & Record" → calls `POST /start-meeting`

#### New API Endpoints in `backend/main.py`

```
POST   /start-meeting         body: {meet_url}    → spawns bot, returns meeting_id
GET    /meeting/{id}          → full meeting JSON
DELETE /meeting/{id}          → deletes meeting + audio file
GET    /meetings/search?q=... → filtered meeting list
```

---

### Phase 5 — CLI Interface

**Goal**: Use the tool from terminal without opening the dashboard.

#### `bot/cli.py`

```bash
# Join a meeting
python bot/cli.py join "https://meet.google.com/xxx-xxxx-xxx"

# List recent meetings
python bot/cli.py list

# Show summary for a meeting
python bot/cli.py summary <meeting_id>
```

---

## File Map

| File | Action | What Changes |
|------|--------|-------------|
| `backend/main.py` | Modify | Diarization pipeline, structured Ollama output, new API endpoints, `/start-meeting` |
| `backend/requirements.txt` | Modify | Add `playwright`, `pyannote.audio`, `python-dotenv`, `torch` |
| `backend/templates/index.html` | Modify | Speaker labels, action items, search, bot trigger form |
| `bot/meet_bot.py` | **Create** | Playwright bot core |
| `bot/audio_capture.js` | **Create** | JS injected for WebRTC audio interception |
| `bot/auth_setup.py` | **Create** | One-time Google auth session setup |
| `bot/cli.py` | **Create** | CLI wrapper |
| `bot/.env.example` | **Create** | Credential template |

---

## Implementation Order

1. `bot/auth_setup.py` → log in to Google, save session
2. `bot/audio_capture.js` → WebRTC audio interception script
3. `bot/meet_bot.py` → full Playwright bot with audio streaming
4. Verify end-to-end: bot joins → audio flows → Whisper transcribes → Ollama summarizes
5. Add pyannote diarization to `backend/main.py`
6. Improve Ollama prompting + structured JSON output in `backend/main.py`
7. Dashboard improvements: speaker labels + action items + search + bot trigger
8. `bot/cli.py` CLI wrapper

---

## Verification Checklist

- [ ] `python bot/auth_setup.py` — opens Chrome, logs into Google, saves session to `bot/session/`
- [ ] `python bot/meet_bot.py "https://meet.google.com/xxx"` — bot joins and appears as participant
- [ ] Audio file appears in `backend/recordings/` when meeting ends
- [ ] Transcript in dashboard shows `Speaker 1:`, `Speaker 2:` labels
- [ ] Action items section populated after processing
- [ ] `curl -X POST http://localhost:8000/start-meeting -d '{"meet_url":"..."}'` works
- [ ] Dashboard search filters meetings correctly
- [ ] Deleting a meeting removes it from `meetings.json` and deletes the audio file

---

## Known Risks & Mitigations

| Risk | Mitigation |
|------|-----------|
| Google detects Playwright as a bot | Use `--disable-blink-features=AutomationControlled`, real Chrome binary, persistent session cookies |
| Meet UI update breaks JS audio patch | Patch both `HTMLMediaElement.play` AND `RTCPeerConnection.ontrack` for redundancy |
| Meet UI update breaks navigation selectors | Use aria-label selectors (more stable than CSS classes); pin Playwright version |
| pyannote.audio is slow for long meetings | Run diarization async after recording ends; show "Processing…" in dashboard |
| Google account flagged / rate limited | Use dedicated bot account; limit to reasonable number of meetings per day |
| JS audio injection fails (Meet internals change) | Fall back to Chrome extension (user-initiated) while bot still handles meeting UI |

---

## Quick Start (once all phases built)

```bash
# Terminal 1: start backend
cd backend && uvicorn main:app --reload

# Terminal 2: join a meeting
python bot/cli.py join "https://meet.google.com/abc-defg-hij"

# View results
open http://localhost:8000
```
