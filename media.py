"""Isolated yt-dlp worker. Only numeric media details are sent to the UI."""
import json
import math
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from yt_dlp import YoutubeDL, parse_options

HEADER_BYTES = 192 * 1024


def number(value):
    try:
        n = float(value)
        if math.isfinite(n) and n > 0:
            return n
    except (ValueError, TypeError, OverflowError):
        pass
    return None


def probe(header=None):
    """Read a local MP4 or a small in-memory MP4 prefix. Never give ffprobe a URL."""
    data = header is not None
    cmd = [
        "ffprobe", "-v", "error", "-protocol_whitelist", "pipe" if data else "file",
        "-f", "mov", "-select_streams", "V:0",
        "-show_entries", "stream=width,height,avg_frame_rate,bit_rate,duration",
        "-of", "json", "pipe:0" if data else "clip.mp4",
    ]
    result = subprocess.run(cmd, input=header, capture_output=True, timeout=8, check=True)
    stream = json.loads(result.stdout)["streams"][0]
    details = {"width": int(stream["width"]), "height": int(stream["height"])}
    if min(details.values()) <= 0:
        raise ValueError("No video dimensions")
    try:
        fps = number(Fraction(stream.get("avg_frame_rate", "0/0")))
    except (ValueError, ZeroDivisionError):
        fps = None
    if fps:
        details["fps"] = round(fps, 3)
    if data:
        if bitrate := number(stream.get("bit_rate")):
            details["vbr"] = round(bitrate / 1000, 2)
    elif duration := number(stream.get("duration")):
        # Header rates can describe just one fragment. Count the video payload
        # alone, excluding audio and MP4 overhead. Never decode or transcode.
        try:
            packets = subprocess.run([
                "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mov",
                "-select_streams", "V:0", "-show_entries", "packet=size",
                "-of", "default=noprint_wrappers=1:nokey=1", "clip.mp4",
            ], capture_output=True, timeout=25, check=True)
            size = sum(int(n) for n in packets.stdout.splitlines() if n.isdigit())
            if size and not packets.stderr:
                details["vbr"] = round(size * 8 / duration / 1000, 2)
        except (OSError, subprocess.SubprocessError):
            pass
    return details


def inspect_prefix(url):
    """Instagram sometimes omits dimensions for progressive MP4 streams."""
    try:
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.port not in (None, 443)
                or parsed.username is not None
                or not (parsed.hostname or "").endswith((".cdninstagram.com", ".fbcdn.net"))):
            return {}
        headers = {"Range": f"bytes=0-{HEADER_BYTES-1}", "Referer": "https://www.instagram.com/",
                   "Accept-Encoding": "identity"}
        with httpx.stream("GET", url, headers=headers, timeout=3.0, follow_redirects=False,
                          verify=os.getenv("CURL_CA_BUNDLE") or True) as response:
            if response.status_code not in (200, 206):
                return {}
            prefix = next(response.iter_raw(chunk_size=HEADER_BYTES), b"")
        if prefix[4:8] == b"ftyp":
            return probe(prefix)
    except (ImportError, ValueError, KeyError, IndexError, OSError, httpx.HTTPError, subprocess.SubprocessError):
        pass  # Missing or late metadata must not prevent the normal selection.
    return {}


def enrich_instagram(formats):
    if not shutil.which("ffprobe"):
        return
    missing = [f for f in formats if f.get("url") and f.get("vcodec") != "none"
               and not f.get("fragments") and not f.get("manifest_url")
               and (not f.get("width") or not f.get("height"))][:3]
    if not missing:
        return
    with ThreadPoolExecutor(max_workers=2) as pool:
        for fmt, details in zip(missing, pool.map(inspect_prefix, [f["url"] for f in missing])):
            if details:
                fmt.update(details)
                fmt.pop("resolution", None)


def summary(info):
    tracks = info.get("requested_formats") or [info]
    video = next((f for f in tracks if f.get("vcodec") != "none"), info)
    stats = {key: number(video.get(key)) for key in ("width", "height", "fps", "vbr")}
    sizes = [number(t.get("filesize")) or number(t.get("filesize_approx")) for t in tracks]
    if all(sizes):
        stats["estimatedBytes"] = int(sum(sizes))
    return {k: v for k, v in stats.items() if v}


def report(stage, details):
    print("clipdock " + json.dumps({"stage": stage, "stats": details}), flush=True)


class MediaDownloader(YoutubeDL):
    def process_video_result(self, info_dict, download=True):
        if info_dict.get("extractor_key") == "Instagram":
            enrich_instagram(info_dict.get("formats") or [])
        return super().process_video_result(info_dict, download)

    def process_info(self, info_dict):
        report("selected", summary(info_dict))
        return super().process_info(info_dict)


def main():
    options = parse_options(sys.argv[1:])
    with MediaDownloader(options.ydl_opts) as downloader:
        if options.options.load_info_filename:
            result = downloader.download_with_info_file(options.options.load_info_filename)
        else:
            result = downloader.download(options.urls)
    if not result and Path("clip.mp4").is_file() and shutil.which("ffprobe"):
        try:
            report("verified", probe())
        except (ValueError, KeyError, IndexError, OSError, subprocess.SubprocessError):
            print("ERROR: Could not verify the downloaded video.", file=sys.stderr)
            return 1
    return result


if __name__ == "__main__":
    sys.exit(main())
