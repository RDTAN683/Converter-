"""Recognize only individual videos. Never pass an arbitrary URL to yt-dlp."""
import re
from urllib.parse import parse_qs, urljoin, urlsplit

import httpx


class LinkError(ValueError):
    pass


INVALID = "Paste a public Instagram, YouTube or Facebook video link."
ID = r"[a-zA-Z0-9_-]{1,40}"


def parse_link(raw):
    value = raw.strip()
    if not 1 <= len(value) <= 2048 or re.search(r"[\s\\\x00-\x1f]", value):
        raise LinkError(INVALID)
    try:
        url = urlsplit(value if "://" in value else "https://" + value)
    except ValueError:
        raise LinkError(INVALID) from None
    host = url.netloc.lower()
    if url.scheme not in ("https", "http") or not re.fullmatch(r"[a-z0-9.-]+", host):
        raise LinkError(INVALID)
    path = url.path.rstrip("/")
    query = parse_qs(url.query)
    host = re.sub(r"^(?:www|m)\.", "", host)
    if host == "instagram.com":
        match = re.fullmatch(rf"/(?:[\w.]+/)?(reels?|p|tv)/({ID})", path)
        if match and match[2] != "audio" and not path.startswith("/share/"):
            kind = "reel" if match[1] == "reels" else match[1]
            return "Instagram", f"https://www.instagram.com/{kind}/{match[2]}/", False
        if re.fullmatch(rf"/share/(?:reel/|p/)?{ID}", path):
            return "Instagram", f"https://www.instagram.com{path}/", True
    if host in {"youtube.com", "youtu.be", "music.youtube.com"}:
        if host == "youtu.be":
            key = path[1:]
        elif path == "/watch":
            key = query.get("v", [""])[0]
        else:
            match = re.fullmatch(r"/(?:shorts|embed|live)/([\w-]+)", path)
            key = match[1] if match else ""
        if re.fullmatch(r"[a-zA-Z0-9_-]{11}", key):
            return "YouTube", f"https://www.youtube.com/watch?v={key}", False
    if host == "fb.watch" and re.fullmatch(rf"/{ID}", path):
        return "Facebook", f"https://fb.watch{path}/", True
    if host in {"facebook.com", "web.facebook.com", "fb.com"}:
        root = "https://www.facebook.com"
        if re.fullmatch(rf"/share/(?:[rv]/)?{ID}", path):
            return "Facebook", root + path + "/", True
        if path in ("/watch", "/video.php", "/video/video.php"):
            key = query.get("v", [""])[0]
            if re.fullmatch(r"[0-9]+", key):
                return "Facebook", f"{root}/watch/?v={key}", False
        if re.fullmatch(r"/(?:reel|[\w.\-]+/videos(?:/[\w.\-]+)?)/[0-9]+", path):
            return "Facebook", root + path + "/", False
    raise LinkError(INVALID)


async def resolve_link(raw):
    platform, url, short = parse_link(raw)
    if not short:
        return platform, url
    # Inspect each redirect before following it, including the platform and path.
    message = f"Open this share link on {platform} and paste the full video address."
    async with httpx.AsyncClient(timeout=8, follow_redirects=False) as client:
        for _ in range(3):
            try:
                async with client.stream("GET", url) as response:
                    if not response.has_redirect_location:
                        break
                    target = urljoin(url, response.headers["location"])
                    other, url, short = parse_link(target)
            except (httpx.HTTPError, ValueError):
                break
            if other != platform:
                break
            if not short:
                return platform, url
    raise LinkError(message)
