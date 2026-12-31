"""Single-worker, personal video downloader. Run with python app.py."""
import asyncio
import base64
import binascii
import os
import secrets
import shutil
import signal
import sys
import tempfile
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from links import LinkError, parse_link, resolve_link

STATIC = Path(__file__).parent / "static"
LIMIT = 512 * 1024 * 1024
TOO_BIG = "This video exceeds 512 MB. Try a lower resolution or a shorter video."
EXPIRED = "This download expired. Please convert the link again."


class Submission(BaseModel):
    url: str = Field(max_length=2048)
    quality: Literal["best", "1080", "720", "480"] = "best"


@dataclass
class Job:
    folder: Path
    platform: str
    state: str = "checking"
    detail: str = ""
    size: int = 0
    expires: float = 0
    task: asyncio.Task | None = None
    readers: int = 0


jobs: dict[str, Job] = {}


def command(url, quality):
    sort = "res" if quality == "best" else f"res:{quality}"
    # Respect a configured system CA bundle on managed networks.
    trust = ["--compat-options", "no-certifi"] if os.getenv("CURL_CA_BUNDLE") else []
    return [
        sys.executable, "-u", "-m", "yt_dlp", *trust, "--ignore-config", "--no-plugin-dirs",
        "--no-cache-dir", "--no-playlist", "--playlist-items", "1",
        "--match-filters", "!is_live & live_status!=?is_upcoming", "--js-runtimes", "node",
        "--max-filesize", str(LIMIT), "--socket-timeout", "15",
        "--retries", "2", "--extractor-retries", "1", "--fragment-retries", "2",
        "--abort-on-unavailable-fragments", "--no-simulate", "--newline",
        "--progress", "--progress-delta", "0.5",
        "--progress-template", "download:transfer %(progress._percent_str)s",
        "--progress-template", "postprocess:packaging",
        "--print", "before_dl:video %(resolution)s",
        "-S", sort + ",fps,br,ext:mp4:m4a", "-f", "bv*+ba/b/bv",
        "--merge-output-format", "mp4", "--remux-video", "mp4",
        "-o", "clip.%(ext)s", "--", url,
    ]


def error_for(platform, log):
    log = log.lower()
    if "filesize" in log or "larger than" in log:
        return TOO_BIG
    if "error: unable to download video data: http error 403" in log:
        return f"{platform} refused the video download (403). Try another public link or try again later."
    if any(word in log for word in ("login", "log in", "sign in", "private", "cookies", "registered users")):
        return f"{platform} requires sign-in or has restricted access. Try a different public video."
    if "429" in log or "rate-limit" in log:
        return f"{platform} is limiting requests. Try again later."
    if "does not pass filter" in log:
        return "Live and upcoming videos aren't supported. Try a recorded video."
    if "no video" in log or "no formats" in log or "does not contain a video" in log:
        return "No downloadable video found. Check that the post contains a video."
    if "ffmpeg" in log and "not found" in log:
        return "FFmpeg is missing. Install it on the server and restart ClipDock."
    return f"Couldn't get this video from {platform}. Check the link is public or try again later."


async def stop(process):
    if process.returncode is None:
        if os.name == "nt":
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/T", "/F", "/PID", str(process.pid),
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            await killer.wait()
        else:
            with suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
    await process.wait()


async def download(job, submission):
    _, url = await resolve_link(submission.url)
    process = await asyncio.create_subprocess_exec(
        *command(url, submission.quality), cwd=job.folder, start_new_session=os.name != "nt",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        stdin=asyncio.subprocess.DEVNULL)
    log = ""
    resolution = ""
    try:
        async for line in process.stdout:
            value = line.decode(errors="replace").strip()
            log = (log + "\n" + value)[-8192:]
            if value.startswith("video "):
                resolution = value[6:] if "x" in value else ""
                job.state = "downloading"
            elif value.startswith("transfer "):
                job.state = "downloading"
                job.detail = value[9:].strip() if "%" in value else ""
            elif value == "packaging":
                job.state, job.detail = "packaging", ""
            if value.startswith("transfer "):
                total = 0
                for part in job.folder.iterdir():
                    with suppress(FileNotFoundError):
                        total += part.stat().st_size
                if total > LIMIT:
                    raise LinkError(TOO_BIG)
        result = await process.wait()
    finally:
        await stop(process)
    output = job.folder / "clip.mp4"
    if result or not output.is_file() or not output.stat().st_size:
        raise LinkError(error_for(job.platform, log))
    job.size = output.stat().st_size
    if job.size > LIMIT:
        raise LinkError(TOO_BIG)
    job.state, job.detail = "ready", resolution


async def convert(job, submission):
    try:
        await asyncio.wait_for(download(job, submission), timeout=600)
    except LinkError as error:
        job.state, job.detail = "error", str(error)
    except TimeoutError:
        job.state, job.detail = "error", "Download timed out. Try a shorter video."
    except Exception:
        job.state, job.detail = "error", "Conversion failed. Check your installation and try again."
    finally:
        job.expires = time.monotonic() + (300 if job.state == "ready" else 30)
        if job.state != "ready":
            shutil.rmtree(job.folder, ignore_errors=True)


def expire():
    for key, job in list(jobs.items()):
        if job.expires and job.expires <= time.monotonic() and not job.readers:
            del jobs[key]
            shutil.rmtree(job.folder, ignore_errors=True)


async def sweep():
    while True:
        await asyncio.sleep(10)
        expire()


@asynccontextmanager
async def lifespan(app):
    cleaner = asyncio.create_task(sweep())
    try:
        yield
    finally:
        tasks = [cleaner, *(job.task for job in jobs.values())]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for job in jobs.values():
            shutil.rmtree(job.folder, ignore_errors=True)
        jobs.clear()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["127.0.0.1", "localhost", "testserver",
                   *filter(None, [os.getenv("RENDER_EXTERNAL_HOSTNAME"),
                                  *os.getenv("ALLOWED_HOSTS", "").split(",")])],
    www_redirect=False,
)


def authorized(header, password):
    scheme, _, encoded = header.partition(" ")
    if scheme.lower() != "basic":
        return False
    try:
        credentials = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        return False
    return secrets.compare_digest(credentials, b"clipdock:" + password.encode())


@app.middleware("http")
async def headers(request: Request, call_next):
    password = os.getenv("CLIPDOCK_PASSWORD")
    if os.getenv("RENDER") and not password:
        return JSONResponse({"detail": "Set CLIPDOCK_PASSWORD to enable this service."}, 503)
    if request.url.path == "/healthz" and request.method in {"GET", "HEAD"}:
        ready = all(shutil.which(tool) for tool in ("node", "ffmpeg", "ffprobe"))
        return JSONResponse({"ready": ready}, 200 if ready else 503)
    if password and not authorized(request.headers.get("authorization", ""), password):
        return JSONResponse({"detail": "Sign in to ClipDock."}, 401,
                            headers={"WWW-Authenticate": 'Basic realm="ClipDock", charset="UTF-8"',
                                     "Cache-Control": "no-store"})
    if request.method in {"POST", "DELETE"}:
        if request.headers.get("x-clipdock") != "1":
            return JSONResponse({"detail": "Use the ClipDock form."}, 403)
        length = request.headers.get("content-length", "0")
        if not length.isdecimal() or len(length) > 6 or int(length) > 16384:
            return JSONResponse({"detail": "Link too long."}, 413)
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/api/jobs", status_code=202)
async def submit(submission: Submission):
    try:
        platform, _, _ = parse_link(submission.url)
    except LinkError as error:
        raise HTTPException(400, str(error)) from None
    expire()
    if len(jobs) >= 12 or sum(not job.expires for job in jobs.values()) >= 2:
        raise HTTPException(429, "All download slots are busy. Try again in a moment.")
    key = secrets.token_urlsafe(24)
    job = Job(Path(tempfile.mkdtemp(prefix="clipdock-")), platform)
    jobs[key] = job
    job.task = asyncio.create_task(convert(job, submission))
    return {"id": key, "platform": platform}


def lookup(key):
    expire()
    if key not in jobs:
        raise HTTPException(404, EXPIRED)
    return jobs[key]


@app.get("/api/jobs/{key}")
async def status(key: str):
    job = lookup(key)
    return {"state": job.state, "detail": job.detail, "size": job.size}


@app.delete("/api/jobs/{key}")
async def cancel(key: str):
    job = lookup(key)
    job.task.cancel()
    await asyncio.gather(job.task, return_exceptions=True)
    job.expires = time.monotonic()
    expire()
    return {"state": "cancelled"}


class Transfer(FileResponse):
    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.job.readers -= 1


@app.get("/api/jobs/{key}/file")
async def file(key: str):
    job = lookup(key)
    if job.state != "ready":
        raise HTTPException(409, "File not ready.")
    response = Transfer(job.folder / "clip.mp4", media_type="video/mp4",
                        filename=f"{job.platform}-{key[:6]}.mp4")
    response.job = job
    job.readers += 1
    return response


app.mount("/", StaticFiles(directory=STATIC, html=True))


if __name__ == "__main__":
    if "--open" in sys.argv:
        import threading
        import webbrowser

        opener = threading.Timer(1.2, webbrowser.open, args=("http://127.0.0.1:8000/",))
        opener.daemon = True
        opener.start()
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"),
                port=int(os.getenv("PORT", "8000")), access_log=False)
