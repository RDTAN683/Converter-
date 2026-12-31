# ClipDock

Convert a public Instagram Reel or video post to an MP4 in your browser. YouTube videos, Shorts and Facebook videos or Reels are also supported. The site starts on Instagram and detects the platform when you paste a link.

## Host a personal instance on Render

[Deploy ClipDock to Render](https://render.com/deploy?repo=https://github.com/RDTAN683/Converter-)

1. Sign in to Render, select your workspace and review the single Free Docker web service in Singapore. If Free is unavailable, stop before accepting any charges.
2. Apply the Blueprint.
3. Once the service is live, open its HTTPS address. No login is required.
4. Check that `/healthz` returns `{"ready":true}` and try a short public Reel you have permission to download.

Anyone with the URL can use the converter and share its limits. Free services can take time to wake up. Temporary downloads disappear on restarts. Some platforms restrict cloud server addresses. If a video fails from Render, try the local launcher. Future changes require a manual deploy from the Render dashboard.

## Start on Windows

1. Install [64-bit Python 3.12 for Windows](https://www.python.org/downloads/windows/) with the Python launcher if you don't have it.
2. Extract the entire ZIP to a writable folder, such as Documents.
3. Double-click **Start-ClipDock.cmd**. On the first run, it downloads the Python packages, FFmpeg and Node.js into a local `.venv` folder. Allow a few minutes and keep the terminal open.
4. The browser opens [ClipDock](http://127.0.0.1:8000/). If it opens too early, refresh it. Press Ctrl+C in the terminal to stop the server.

If installation fails, check the internet connection, confirm Python 3.12 is available and run the launcher again. If you move the folder or change Python versions, remove the generated `.venv` folder and run the launcher again.

## Use it

Copy a public video link with **Share → Copy link**, paste it in ClipDock, leave **Best available** selected and click **Download MP4**. If the browser asks about clipboard access, you can also paste directly into the text field. Use **Save again** within five minutes if the automatic download doesn't start.

### Download several videos

Paste a list into the link field or turn on **Multiple links**. Put one link per line. You can mix Instagram, YouTube and Facebook in a batch of up to ten distinct links. ClipDock skips exact repeats. Select one quality and press **Download all**. Keep the tab open while it processes two videos at a time.

Each MP4 downloads separately. Allow multiple downloads in your browser if prompted. Each completed row has a **Save** link for five minutes. **Cancel** stops unfinished items, and **Retry failed links** repeats only failed items. Switch off **Multiple links** to return to single-video quality previews.

### Quality and limits

- **Check quality** previews the selected stream without saving the video. The preview shows the dimensions, frame rate, video bitrate and approximate file size when reported by the platform. A fresh download can differ if available streams change.
- **Best available** has no resolution ceiling. You can also prefer 4K (2160p), QHD (1440p), 1080p, 720p or 480p. Portrait videos use the short edge. The app reports the selected dimensions if the requested resolution is unavailable. It never upscales.
- **Quality** uses the platform's available streams. It cannot recover detail lost during upload. Best available prioritizes resolution, then frame rate and bitrate. The other choices prefer a stream at or below the selected short-edge resolution. When none is available the smallest larger stream may be used.
- **Instagram** can omit MP4 dimensions. When FFprobe is installed, ClipDock tries reading a small header from up to three unlabelled Instagram CDN streams before ranking them. Missing metadata and access restrictions can affect the choice. The server checks the saved file's video stream with FFprobe and displays its actual dimensions and available frame rate and bitrate. Without FFprobe, such as on a Windows installation with only the bundled FFmpeg, the site shows the source details instead.
- **Audio and video** are copied without re-encoding. Separate streams are merged with FFmpeg. A silent source stays silent. Some MP4s use AV1, VP9 or Opus and may need a compatible player. A conversion can fail if a stream can't be put in MP4 without transcoding.
- **Links** must point to an individual recorded video. For a carousel, only the first item is processed. If a shortened share link fails, open the post in a browser and copy its full address. Use only videos you own or have permission to save.
- **Access** depends on what the platform makes available to your network without a login. Private, restricted, unavailable and live videos aren't supported. No account credentials or browser cookies are requested. A platform can also limit requests for public posts.
- **Limits** are two active conversions, 512 MiB per finished file and ten minutes per conversion. Progress is per transfer and can restart when audio is downloaded separately. Temporary files expire after five minutes, with in-progress transfers allowed to finish. Files saved by your browser stay on your device.

## Run with Docker

From this directory with Docker Compose installed, run the following command.

```sh
docker compose up --build
```

Visit [the local site](http://127.0.0.1:8000/). Stop it with Ctrl+C and use `docker compose down` to remove the container.

## Run manually on Linux or macOS

Install Python 3.12, FFmpeg (including ffprobe) and Node.js 24. Then run these commands in the project folder.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Visit [the local site](http://127.0.0.1:8000/). Run `python -m unittest -v` to test URL handling, file serving, expiry and stream preservation. The media test generates a short synthetic clip and uses a loopback HTTP server. It does not require a social media account.

## Hosting and maintenance

The FastAPI server serves both the frontend and the converter. Opening the HTML file directly or hosting the static files alone cannot run the downloader. The default configuration is for one person on a local machine. Keep the app on loopback unless you have configured a private host with access controls.

For a private Docker deployment, use one worker and one instance. Set `PORT` as needed and set `ALLOWED_HOSTS` to the external hostname without the scheme or port. Put authentication, TLS, rate limits, disk quotas and network isolation in front of it before exposing it on any shared network. The built-in limits are for personal use. Temporary job identifiers grant access to the associated file, so keep request paths out of access logs. Temporary data uses the OS temporary directory. An abrupt process kill may leave a clipdock- folder there.

If public links stop working after a platform change, test a newer [yt-dlp](https://github.com/yt-dlp/yt-dlp) release in the virtual environment with `python -m pip install -U "yt-dlp[default,curl-cffi]"` and rerun the tests. Update the pin in requirements.txt and rebuild if using Docker.

Jersey 10 and DM Sans are bundled locally with their SIL Open Font License texts in static/.
