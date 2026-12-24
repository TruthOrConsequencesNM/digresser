import asyncio
import json
import os
import re
import threading
import time
import uuid
import webbrowser
from datetime import datetime
from pathlib import Path

import anthropic
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

load_dotenv()

app = FastAPI()


def get_client(request_key: str | None) -> anthropic.Anthropic:
    """Build a client from the per-request key, falling back to the environment."""
    key = request_key or os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise HTTPException(401, "No API key. Add one via the menu in the app.")
    return anthropic.Anthropic(api_key=key)

STATIC_DIR = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
SESSIONS_DIR = Path(__file__).parent / "sessions"
SESSIONS_DIR.mkdir(exist_ok=True)

_SAFE_FILENAME = re.compile(r'^[a-f0-9]{12}\.json$')


def _session_path(filename: str) -> Path:
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid session filename")
    return SESSIONS_DIR / filename


class QueryRequest(BaseModel):
    messages: list[dict]
    system: str | None = None


class SummarizeRequest(BaseModel):
    content: str


@app.post("/summarize")
async def summarize(request: SummarizeRequest, x_api_key: str | None = Header(default=None)):
    client = get_client(x_api_key)
    response = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=30,
        messages=[{
            "role": "user",
            "content": f"Summarize the following in 4-6 words as a short branch label. Reply ONLY with those words, no quotes, no punctuation:\n\n{request.content[:3000]}"
        }]
    )
    text = next((b.text for b in response.content if b.type == "text"), "Branch")
    return {"summary": text.strip()}


@app.get("/", response_class=HTMLResponse)
async def root():
    return (STATIC_DIR / "index.html").read_text(encoding="utf-8")


_SYSTEM_BASE = (
    "You are running inside Digresser, a branching LLM interface. "
    "The interface supports interactive code execution: any ```html, ```javascript, or ```js "
    "code block you produce will display a ▶ Run button that executes the code in a sandboxed "
    "iframe directly in the browser. "
    "When the user asks you to draw, visualize, animate, or render anything — including Three.js "
    "scenes, charts, simulations, or interactive demos — always generate a self-contained ```html "
    "code block. Include all dependencies via CDN (e.g. three.js from unpkg or cdnjs), inline all "
    "JavaScript, and make it runnable with a single click. Never tell the user to save the file or "
    "open it separately; it will run right here."
)


@app.post("/query")
async def query(request: QueryRequest, x_api_key: str | None = Header(default=None)):
    client = get_client(x_api_key)

    def generate():
        kwargs = dict(model="claude-opus-4-6", max_tokens=8096, messages=request.messages)
        combined_system = _SYSTEM_BASE
        if request.system:
            combined_system = _SYSTEM_BASE + "\n\n" + request.system
        kwargs["system"] = combined_system
        with client.messages.stream(**kwargs) as stream:
            for event in stream:
                if event.type == "content_block_start":
                    block = event.content_block
                    if block.type == "text":
                        yield f"data: {json.dumps({'type': 'text_start'})}\n\n"

                elif event.type == "content_block_delta":
                    delta = event.delta
                    if delta.type == "text_delta":
                        yield f"data: {json.dumps({'type': 'text', 'text': delta.text})}\n\n"

                elif event.type == "message_stop":
                    final = stream.get_final_message()
                    usage = {
                        "input_tokens": final.usage.input_tokens,
                        "output_tokens": final.usage.output_tokens,
                    }
                    yield f"data: {json.dumps({'type': 'done', 'usage': usage})}\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream")


# ── Session persistence ────────────────────────────────────────────────────────

@app.get("/sessions")
async def list_sessions():
    result = []
    for f in sorted(SESSIONS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            content = json.loads(f.read_text(encoding="utf-8"))
            result.append({
                "filename": f.name,
                "name": content.get("name", f.stem),
                "updatedAt": content.get("updatedAt", ""),
                "threadCount": len(content.get("threads", [])),
                "nodeCount": content.get("nodeCounter", 0),
            })
        except Exception:
            pass
    return result


@app.post("/sessions")
async def save_session(request: Request):
    body = await request.json()
    filename = body.get("filename")
    if filename:
        _session_path(filename)  # validate
    else:
        filename = f"{uuid.uuid4().hex[:12]}.json"
    body["filename"] = filename
    body["updatedAt"] = datetime.now().isoformat()
    (SESSIONS_DIR / filename).write_text(json.dumps(body, indent=2), encoding="utf-8")
    return {"filename": filename, "updatedAt": body["updatedAt"]}


@app.get("/sessions/{filename}")
async def get_session(filename: str):
    path = _session_path(filename)
    if not path.exists():
        raise HTTPException(404, "Session not found")
    return json.loads(path.read_text(encoding="utf-8"))


@app.delete("/sessions/{filename}")
async def delete_session(filename: str):
    path = _session_path(filename)
    if path.exists():
        path.unlink()
    return {"ok": True}


def open_browser():
    time.sleep(1.2)
    webbrowser.open("http://localhost:8000")


if __name__ == "__main__":
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("No ANTHROPIC_API_KEY in environment — you can add a key from the menu in the app.")

    threading.Thread(target=open_browser, daemon=True).start()
    print("Starting Digresser at http://localhost:8000")
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning")
