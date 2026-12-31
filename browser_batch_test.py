"""Optional smoke test. Install Playwright and Chromium, then run python browser_batch_test.py."""

import os
import threading

import uvicorn
import app
from test_clipdock import Fixture, LINK, stream_hash
from playwright.sync_api import sync_playwright

with Fixture() as folder, sync_playwright() as p:
    server = uvicorn.Server(uvicorn.Config(app.app, port=8998, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
    page = b.new_page(viewport={"width": 390, "height": 844})
    page.set_default_timeout(18000)
    errors = []
    downloads = []
    page.on("pageerror", lambda x: errors.append(str(x)))
    page.on("download", lambda d: downloads.append(d))
    page.goto("http://127.0.0.1:8998")
    page.click("#multiple")
    page.fill(
        "#links", "\n".join("https://instagram.com/p/abc" + str(i) for i in range(11))
    )
    page.click("#convert")
    assert page.locator("#linkRows textarea").count() == 11
    assert "10" in page.inner_text("#status")
    page.click("#clearMany")
    page.click("#multiple")
    links = [
        LINK,
        "https://youtu.be/AbcDefg-123",
        "https://facebook.com/reel/123/",
        LINK,
        "badlink",
    ]
    page.locator("#link").evaluate(
        """(el,text)=>{const dt=new DataTransfer(); dt.setData('text/plain',text);el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,cancelable:true}))}""",
        "\n".join(links),
    )
    assert page.is_checked("#multiple")
    assert page.locator("#linkRows textarea").count() == 5
    assert page.locator("#links").evaluate("f => f.clientHeight >= 48 && f.scrollHeight == f.clientHeight")
    page.locator("#links").evaluate(
        """(el,text)=>{el.setSelectionRange(el.value.length,el.value.length);
        const dt=new DataTransfer(); dt.setData('text/plain',text);
        el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,cancelable:true}))}""",
        links[2],
    )
    assert page.locator("#links").input_value() == LINK
    assert page.locator("#linkRows textarea").nth(1).input_value() == links[2]
    page.click("[aria-label='Remove Link 2']")
    page.click("#addLink")
    page.click("[aria-label='Remove Link 6']")
    page.select_option("#quality", "2160")
    page.click("#convert")
    page.wait_for_selector("#queue li[data-state=working]")
    page.click("#convert")
    assert page.locator("li[data-state=cancelled]").count() == 4
    page.click("#convert")
    page.wait_for_selector("#retry:visible")
    print(page.inner_text("#results"), len(downloads), errors, flush=True)

    assert len(downloads) == 3
    assert page.locator("li[data-state=ready]").count() == 3
    for d in downloads:
        assert stream_hash(folder / "video.mp4", "v") == stream_hash(d.path(), "v")
    with page.expect_download():
        page.locator("#queue a").first.click()
    page.click("#retry")
    page.wait_for_selector("#retry:visible")
    assert len(downloads) == 4
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    page.click("#clearMany")
    assert page.locator("#results").is_hidden()
    assert page.locator("#links").input_value() == ""
    page.set_viewport_size({"width": 1366, "height": 768})
    page.click("#multiple")
    page.fill("#link", LINK)
    with page.expect_download():
        page.click("#convert")
    assert not errors, errors
    print("Batch and single passed")
    b.close()
    server.should_exit = True
    t.join(4)
