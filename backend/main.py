import os
import json
import asyncio
import time
import requests
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from fastapi.templating import Jinja2Templates
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse
import mlx_whisper

app = FastAPI()
templates = Jinja2Templates(directory="templates")

os.makedirs("recordings", exist_ok=True)
app.mount("/recordings", StaticFiles(directory="recordings"), name="recordings")

MEETINGS_FILE = "meetings.json"

if not os.path.exists(MEETINGS_FILE):
    with open(MEETINGS_FILE, "w") as f:
        json.dump([], f)

def load_meetings():
    with open(MEETINGS_FILE, "r") as f:
        return json.load(f)

def save_meeting(meeting):
    meetings = load_meetings()
    meetings.append(meeting)
    with open(MEETINGS_FILE, "w") as f:
        json.dump(meetings, f, indent=4)

@app.get("/", response_class=HTMLResponse)
async def dashboard(request: Request):
    meetings = load_meetings()
    return templates.TemplateResponse("index.html", {"request": request, "meetings": meetings})

@app.websocket("/record")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    
    timestamp = int(time.time())
    audio_path = f"recordings/recording_{timestamp}.webm"
    
    try:
        with open(audio_path, "wb") as f:
            while True:
                data = await websocket.receive_bytes()
                f.write(data)
    except WebSocketDisconnect:
        print(f"Recording stopped. Processing audio: {audio_path}...")
        asyncio.create_task(process_meeting(timestamp, audio_path))

async def process_meeting(timestamp, audio_path):
    print("Transcribing with MLX Whisper...")
    try:
        # Using MLX-Community Whisper Large v3 (Fastest and highly accurate for English and Hindi)
        result = mlx_whisper.transcribe(audio_path, path_or_hf_repo="mlx-community/whisper-large-v3-mlx")
        transcript = result["text"]
        print("Transcription complete!")
        
        print("Summarizing with Ollama (gemma4:e4b)...")
        prompt = f"Please summarize the following meeting transcript. Provide a brief overview, key discussion points, and action items.\n\nTranscript:\n{transcript}"
        
        response = requests.post("http://localhost:11434/api/generate", json={
            "model": "gemma4:e4b",
            "prompt": prompt,
            "stream": False
        })
        
        summary = "Summary could not be generated."
        if response.status_code == 200:
            summary = response.json().get("response", "")
            
        print("Summarization complete!")
        
        meeting_data = {
            "id": timestamp,
            "date": time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(timestamp)),
            "audio_file": audio_path,
            "transcript": transcript,
            "summary": summary
        }
        
        save_meeting(meeting_data)
        
    except Exception as e:
        print(f"Error processing meeting: {e}")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
