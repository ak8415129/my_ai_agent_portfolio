"""API for Ankit's portfolio. Vercel finds the `app` object in this file automatically."""
import json
import logging
import os
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import agent

BASE = Path(__file__).parent
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_MODELS = "openai/gpt-oss-120b,openai/gpt-oss-20b"
log = logging.getLogger("portfolio")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

# ---------- abuse protection (best effort: memory is per server instance) ----------
PER_MINUTE, PER_DAY = 8, 60
_hits: dict[str, deque] = defaultdict(deque)


def rate_limit(request: Request) -> None:
    ip = request.headers.get("x-real-ip") or (request.client.host if request.client else "unknown")
    now, hits = time.time(), _hits[ip]
    while hits and now - hits[0] > 86400:
        hits.popleft()
    if len(hits) >= PER_DAY or sum(1 for t in hits if now - t < 60) >= PER_MINUTE:
        raise HTTPException(429, "You are sending messages quickly. Please wait a minute and try again.")
    hits.append(now)


# ---------- Groq ----------
def busy_message() -> str:
    return ("The AI agent is at its free usage limit right now. Please try again in a minute, "
            f"or email Ankit at {agent.PROFILE['basics']['email']}.")


async def groq_request(payload: dict, stream: bool) -> tuple[httpx.AsyncClient, httpx.Response]:
    """Try each model in turn; move on if one is rate limited, retired or failing."""
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key:
        log.error("GROQ_API_KEY is not set")
        raise HTTPException(503, f"The AI agent is not set up yet. Please email {agent.PROFILE['basics']['email']}.")
    models = [m.strip() for m in os.getenv("GROQ_MODELS", DEFAULT_MODELS).split(",") if m.strip()]
    client = httpx.AsyncClient(timeout=httpx.Timeout(45, connect=10))
    for model in models:
        body = {**payload, "model": model, "stream": stream}
        if "gpt-oss" in model:
            body.update(reasoning_effort="low", include_reasoning=False)
        try:
            req = client.build_request("POST", GROQ_URL, json=body, headers={"Authorization": f"Bearer {key}"})
            res = await client.send(req, stream=stream)
            if res.status_code == 200:
                return client, res
            await res.aread()
            log.warning("Groq %s returned %s: %s", model, res.status_code, res.text[:300])
        except httpx.HTTPError as exc:
            log.warning("Groq %s request failed: %r", model, exc)
    await client.aclose()
    raise HTTPException(503, busy_message())


# ---------- API ----------
class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=40)


class FitRequest(BaseModel):
    job_description: str = Field(min_length=40, max_length=20000)


@app.get("/api/health")
def health():
    return {"ok": True, "ai_configured": bool(os.getenv("GROQ_API_KEY", "").strip())}


@app.get("/api/profile")
def profile():
    p = agent.PROFILE
    public = {k: p[k] for k in ("basics", "views", "experience", "projects", "skills",
                                "education", "achievements", "certifications")}
    public["suggestions"] = p["agent"]["suggestions"]
    public["experience_text"] = agent.experience_text()
    return public


@app.post("/api/chat")
async def chat(body: ChatRequest, request: Request):
    rate_limit(request)
    last = body.messages[-1]
    if last.role != "user" or len(last.content) > 800:
        raise HTTPException(400, "Please keep questions under 800 characters, or use Check job fit.")
    # Only the recent turns are sent, trimmed, to stay inside the free token limits.
    history = [{"role": m.role, "content": m.content[:900]} for m in body.messages[-6:]]
    client, res = await groq_request({
        "messages": [{"role": "system", "content": agent.chat_system_prompt()}, *history],
        "temperature": 0.3,
        "max_completion_tokens": 1000,
    }, stream=True)

    async def text_stream():
        sent = False
        try:
            async for line in res.aiter_lines():
                if not line.startswith("data: ") or line == "data: [DONE]":
                    continue
                choices = json.loads(line[6:]).get("choices") or [{}]
                piece = (choices[0].get("delta") or {}).get("content")
                if piece:
                    sent = True
                    yield piece
        except (httpx.HTTPError, json.JSONDecodeError) as exc:
            log.warning("Stream interrupted: %r", exc)
            if sent:
                yield "\n\n(The reply was cut off. Please ask again.)"
        finally:
            await res.aclose()
            await client.aclose()
        if not sent:
            yield busy_message()

    return StreamingResponse(text_stream(), media_type="text/plain; charset=utf-8",
                             headers={"Cache-Control": "no-store"})


@app.post("/api/fit")
async def fit(body: FitRequest, request: Request):
    rate_limit(request)
    jd = body.job_description[:6000]
    client, res = await groq_request({
        "messages": [
            {"role": "system", "content": agent.fit_system_prompt()},
            {"role": "user", "content": f"<job_description>\n{jd}\n</job_description>"},
        ],
        "temperature": 0,
        "max_completion_tokens": 2400,
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "job_fit", "strict": True, "schema": agent.fit_schema()}},
    }, stream=False)
    try:
        result = json.loads(res.json()["choices"][0]["message"]["content"])
        if not result["is_job_description"] or not result["requirements"]:
            raise HTTPException(422, "That does not look like a job description. Paste the role's responsibilities and requirements.")
        scored = agent.score_fit(result)
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        log.warning("Could not read fit result: %r", exc)
        raise HTTPException(502, "The analysis did not come through. Please try again.")
    finally:
        await client.aclose()
    scored["truncated"] = len(body.job_description) > 6000
    return scored


# Website files. Keep this last so the /api routes above take priority.
app.mount("/", StaticFiles(directory=BASE / "web", html=True), name="web")
