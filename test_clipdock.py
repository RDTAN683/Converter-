"""Run with python -m unittest -v. Media tests use only a local generated fixture."""
import functools
import json
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
from links import LinkError, parse_link

LINK = "https://www.instagram.com/reel/Example_123/?igsh=abc"
HEADERS = {"X-ClipDock": "1"}


class Links(unittest.TestCase):
    def test_instagram(self):
        self.assertEqual(parse_link(LINK), ("Instagram", LINK.split("?")[0], False))
        self.assertEqual(parse_link("instagram.com/user/reels/Ab-12/")[1],
                         "https://www.instagram.com/reel/Ab-12/")
        self.assertEqual(parse_link("www.instagram.com/p/XYZ/")[0], "Instagram")
        self.assertTrue(parse_link("instagram.com/share/reel/ABC/")[2])

    def test_youtube(self):
        regular = "https://www.youtube.com/watch?v=AbcDefg-123"
        for link in [regular + "&list=XYZ", "youtu.be/AbcDefg-123?si=x",
                     "youtube.com/shorts/AbcDefg-123"]:
            self.assertEqual(parse_link(link), ("YouTube", regular, False))

    def test_facebook(self):
        for link in ["facebook.com/reel/123/", "m.facebook.com/watch?v=123",
                     "facebook.com/name/videos/123/", "fb.watch/Example/",
                     "facebook.com/share/v/AbC/?mibextid=a"]:
            self.assertEqual(parse_link(link)[0], "Facebook")

    def test_reject(self):
        for link in ["", "http://127.0.0.1/x", "https://instagram.com.fake.org/p/abc",
                     "https://secret@instagram.com/p/42", "instagram.com:123/p/foo",
                     "file:///etc/passwd", "instagram.com/reels/audio/123",
                     "instagram.com/profile/", "youtu.be/not-an-id", "youtube.com/playlist?list=xy",
                     "instagram.com/p/../", "https://facebook.com/redirect?url=http://localhost"]:
            with self.subTest(link=link), self.assertRaises(LinkError):
                parse_link(link)

    def test_download_denied(self):
        error = "ERROR: unable to download video data: HTTP Error 403: Forbidden"
        self.assertIn("403", app.error_for("YouTube", error))

    def test_requests(self):
        with TestClient(app.app) as client:
            self.assertEqual(client.get("/").status_code, 200)
            self.assertEqual(client.get("/api/jobs/missing").status_code, 404)
            self.assertEqual(client.post("/api/jobs", json={"url":LINK}).status_code, 403)
            self.assertEqual(client.post("/api/jobs", headers=HEADERS,
                                         json={"url":"invalid"}).status_code, 400)
            self.assertEqual(client.post("/api/jobs", headers=HEADERS,
                                         json={"url":LINK, "quality":"4K"}).status_code, 422)


class LocalHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Fixture:
    def __enter__(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name)
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=180x320:rate=30",
                        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "1", "-map", "0:v",
                        "-c:v", "libx264", "video.mp4", "-t", "1", "-map", "1:a", "-c:a", "aac", "audio.m4a"],
                       cwd=self.path, check=True)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(LocalHandler, directory=str(self.path)))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        host = f"http://127.0.0.1:{self.server.server_port}/"
        info = {"id":"sample", "title":"Test", "extractor":"test", "extractor_key":"Test",
                "formats":[{"url":host+"video.mp4", "acodec":"none", "vcodec":"avc1",
                            "width":180, "height":320, "fps":30, "format_id":"v"},
                           {"url":host+"audio.m4a", "vcodec":"none", "acodec":"mp4a", "format_id":"a"}]}
        meta = self.path / "info.json"
        meta.write_text(json.dumps(info))
        original = app.command
        self.hook = patch.object(app, "command", lambda url, q:
                                 original(url, q)[:-2] + ["--load-info-json", str(meta)])
        self.hook.start()
        return self.path

    def __exit__(self, *_):
        self.hook.stop()
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()


def stream_hash(path, kind):
    return subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-map", f"0:{kind}:0",
                                    "-c", "copy", "-f", "streamhash", "-"])


@unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg required")
class Media(unittest.TestCase):
    def test_download(self):
        with Fixture() as folder, TestClient(app.app, headers=HEADERS) as client:
            response = client.post("/api/jobs", json={"url":LINK})
            self.assertEqual(response.status_code, 202)
            key = response.json()["id"]
            path = "/api/jobs/" + key
            for _ in range(200):
                status = client.get(path).json()
                if status["state"] in ("error", "ready"):
                    break
                time.sleep(.1)
            self.assertEqual(status["state"], "ready", status)
            result = client.get(path+"/file")
            self.assertEqual(result.headers["content-type"], "video/mp4")
            self.assertEqual(len(result.content), status["size"])
            final = folder / "result.mp4"
            final.write_bytes(result.content)
            if shutil.which("ffprobe"):
                packets = subprocess.check_output([
                    "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                    "packet=size", "-of", "json", str(final)])
                video_bytes = sum(int(p["size"]) for p in json.loads(packets)["packets"])
                self.assertAlmostEqual(status["stats"]["vbr"], video_bytes * 8 / 1000, places=1)
            for source, kind in [("audio.m4a", "a"), ("video.mp4", "v")]:
                self.assertEqual(stream_hash(folder / source, kind), stream_hash(final, kind))
            self.assertEqual(client.get(path+"/file", headers={"Range":"bytes=0-19"}).status_code, 206)
            job = app.jobs[key]
            job.expires = time.monotonic() - 1
            self.assertEqual(client.get(path).status_code, 404)
            self.assertFalse(job.folder.exists())


class Hosting(unittest.TestCase):
    def test_public_access(self):
        with patch.dict("os.environ", {"RENDER": "true"}):
            with TestClient(app.app) as client:
                for path in ["/", "/app.js", "/healthz"]:
                    response = client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertNotIn("www-authenticate", response.headers)
                self.assertEqual(client.get("/api/jobs/abc/file").status_code, 404)


class Quality(unittest.TestCase):
    def test_unlabelled_instagram_format(self):
        import media
        urls = [{"url": "https://example.cdninstagram.com/video.mp4"},
                {"url": "https://example.fbcdn.net/video.mp4", "width": 720, "height": 1280}]
        with patch("media.shutil.which", return_value="ffprobe"), patch(
                "media.inspect_prefix", return_value={"width": 1080, "height": 1920}) as inspect:
            media.enrich_instagram(urls)
            inspect.assert_called_once_with(urls[0]["url"])
            self.assertEqual(urls[0]["width"], 1080)
            self.assertEqual(urls[1]["width"], 720)
        with patch("media.httpx.stream") as stream:
            self.assertEqual(media.inspect_prefix("https://cdninstagram.com.example.org/test"), {})
            stream.assert_not_called()

    @unittest.skipUnless(shutil.which("ffprobe") and shutil.which("ffmpeg"), "Media tools required")
    def test_vertical_4k_and_previews(self):
        from media import probe
        with Fixture() as folder, TestClient(app.app, headers=HEADERS) as client:
            meta = folder / "info.json"
            info = json.loads(meta.read_text())
            base = info["formats"][0]
            # One full-size frame with a front-loaded moov atom for header inspection.
            source = folder / "4k.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=2160x3840:rate=30",
                            "-frames:v", "1", "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast",
                            "-movflags", "+faststart", str(source)], check=True)
            self.assertEqual(probe(source.read_bytes()[:192*1024])["height"], 3840)
            for index, (width, fps, br, preference) in enumerate([
                    (1080, 60, 6000, 10), (1440, 60, 7500, 0), (2160, 24, 19000, 0),
                    (2160, 30, 16000, 0), (2160, 30, 8000, 0)]):
                info["formats"].append(dict(base, width=width, height=width*16//9, vbr=br,
                                            preference=preference, fps=fps, format_id=f"v{index}",
                                            url=base["url"].replace("video.mp4", "4k.mp4")))
            meta.write_text(json.dumps(info))
            for quality, preview, expected in [("best", True, 2160), ("1440", True, 1440),
                                               ("720", True, 180), ("2160", False, 2160)]:
                with self.subTest(quality=quality):
                    request = {"url": LINK, "quality": quality, "preview": preview}
                    key = client.post("/api/jobs", json=request).json()["id"]
                    path = "/api/jobs/" + key
                    for _ in range(300):
                        status = client.get(path).json()
                        if status["state"] in ("preview", "ready", "error"):
                            break
                        time.sleep(.1)
                    self.assertEqual(status["state"], "preview" if preview else "ready", status)
                    self.assertEqual(status["stats"]["width"], expected)
                    if preview:
                        self.assertEqual(client.get(path+"/file").status_code, 409)
                        if quality == "best":
                            self.assertEqual(status["stats"]["vbr"], 16000)
                    else:
                        self.assertTrue(status["verified"])
                        final = folder / "final.mp4"
                        final.write_bytes(client.get(path+"/file").content)
                        self.assertEqual(stream_hash(source, "v"), stream_hash(final, "v"))
