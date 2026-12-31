const $ = selector => document.querySelector(selector);
const input = $('#link');
const form = $('form');
const platforms = [...document.querySelectorAll('[data-site]')];
const controller = $('#convert');
let selected = 'Instagram';
let active = null;
let expiry;

$('#help').onclick = () => $('dialog').showModal();
$('#close').onclick = () => $('dialog').close();
$('dialog').onclick = e => {
  const r = $('dialog').getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $('dialog').close();
};
function theme(night) {
  document.documentElement.classList.toggle('night', night);
  $('#theme').setAttribute('aria-label', 'Switch to ' + (night ? 'day' : 'night') + ' mode');
  drawLandscape();
}
try { theme(localStorage.getItem('night') === 'true'); } catch { theme(false); }
$('#theme').onclick = () => {
  const night = !document.documentElement.classList.contains('night');
  theme(night);
  try { localStorage.setItem('night', night); } catch {}
};

function feedback(message = '', kind = '') {
  clearTimeout(expiry);
  $('#metrics').hidden = true;
  $('#feedback').hidden = !message;
  $('#feedback').className = kind;
  $('#status').textContent = message;
  $('#save').hidden = true;
}
function choose(site) {
  selected = site;
  platforms.forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.site === site));
  input.placeholder = {
    Instagram: 'Paste an Instagram link here',
    YouTube: 'Paste a YouTube link here',
    Facebook: 'Paste a Facebook link here'
  }[site];
}
function update() {
  feedback();
  const text = input.value.trim();
  $('#inspect').hidden = $('#clear').hidden = !text;
  $('#paste').hidden = !!text;
  try {
    const host = new URL(text.includes('://') ? text : 'https://' + text).hostname.replace(/^(www|m|web|music)\./, '');
    if (host === 'instagram.com') choose('Instagram');
    if (['youtube.com', 'youtu.be'].includes(host)) choose('YouTube');
    if (['facebook.com', 'fb.watch', 'fb.com'].includes(host)) choose('Facebook');
  } catch {}
}
platforms.forEach(btn => btn.onclick = () => {
  if (btn.dataset.site !== selected) {
    input.value = '';
    update();
    choose(btn.dataset.site);
  }
  input.focus();
});
input.oninput = update;
$('#clear').onclick = () => { input.value = ''; update(); input.focus(); };
$('#quality').onchange = () => feedback();
$('#paste').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) throw new Error();
    if (!active) { input.value = text.trim(); update(); }
  } catch {
    input.focus();
    feedback('Paste directly in the link box with Ctrl+V, Cmd+V or a long press.');
  }
};
function busy(value) {
  for (const el of [input, $('#quality'), $('#platforms'), $('#clear'), $('#paste'), $('#inspect')]) el.disabled = value;
  controller.classList.toggle('busy', value);
  controller.querySelector('span').textContent = value ? 'Cancel' : 'Download MP4';
}
async function api(path, method = 'GET', body) {
  const response = await fetch('/api/jobs' + path, {
    method, headers: {'Content-Type':'application/json', 'X-ClipDock':'1'},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Please check the video link.');
  return data;
}
function fileSize(bytes) {
  return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
}
function showQuality(result) {
  const {width, height, fps, vbr, estimatedBytes} = result.stats || {};
  const shortEdge = Math.min(width, height);
  const longEdge = Math.max(width, height);
  const label = shortEdge === 2160 && longEdge >= 3840 ? '4K' :
    shortEdge === 1440 && longEdge === 2560 ? 'QHD' : '';
  const metrics = $('#metrics');
  const title = document.createElement('strong');
  const dims = shortEdge ? width + ' × ' + height : 'Resolution unavailable';
  title.textContent = [result.verified ? 'Verified MP4' : 'Selected stream', dims, label].filter(Boolean).join(' · ');
  const values = [];
  if (fps) values.push(Number(fps.toFixed(2)) + ' fps');
  if (vbr) values.push((result.verified ? '' : '≈ ') + Math.round(vbr).toLocaleString() + ' kbps video');
  if (result.size) values.push(fileSize(result.size));
  else if (estimatedBytes) values.push('≈ ' + fileSize(estimatedBytes));
  metrics.replaceChildren(title, document.createTextNode(values.join(' · ')));
  const requested = Number($('#quality').value);
  if (requested && shortEdge && requested !== shortEdge) {
    const note = document.createElement('div');
    note.textContent = requested + 'p unavailable. Selected ' + shortEdge + 'p.';
    metrics.append(note);
  }
  metrics.hidden = false;
}
function showResult(path, result) {
  feedback('MP4 ready');
  showQuality(result);
  const save = $('#save');
  save.href = '/api/jobs' + path + '/file';
  save.hidden = false;
  save.click();
  expiry = setTimeout(() => feedback('Download expired. Convert again to get a new copy.'), 295000);
}
$('#inspect').onclick = () => submitJob(true);
form.onsubmit = event => {
  event.preventDefault();
  submitJob(false);
};
async function submitJob(preview) {
  if (active) {
    active.cancelled = true;
    if (active.path) api(active.path, 'DELETE').catch(() => {});
    active = null;
    busy(false);
    feedback('Download cancelled.');
    return;
  }
  if (!input.value.trim()) {
    input.focus();
    feedback('Paste a video link to get started.', 'error');
    return;
  }
  const task = active = {};
  busy(true);
  feedback('Checking the video link…', 'progress');
  try {
    const job = await api('', 'POST', {url:input.value.trim(), quality:$('#quality').value, preview});
    task.path = '/' + job.id;
    if (task.cancelled) { await api(task.path, 'DELETE'); return; }
    choose(job.platform);
    while (!task.cancelled) {
      await new Promise(resolve => setTimeout(resolve, 850));
      if (task.cancelled) return;
      const data = await api(task.path);
      if (task.cancelled) return;
      if (data.state === 'error') throw new Error(data.detail);
      if (data.state === 'preview') {
        feedback('Quality checked. Download when ready.');
        showQuality(data);
        return;
      }
      if (data.state === 'ready') { showResult(task.path, data); return; }
      const message = {
        checking: 'Checking ' + job.platform + '…',
        downloading: 'Downloading video and audio… ' + data.detail,
        packaging: 'Preparing your MP4…'
      };
      feedback(message[data.state], 'progress');
      if (data.stats) showQuality(data);
    }
  } catch (error) {
    if (!task.cancelled) feedback(error.name === 'Error' ? error.message :
      'Cannot reach ClipDock. Check that the server is running and try again.', 'error');
  } finally {
    if (active === task) { active = null; busy(false); }
  }
};
