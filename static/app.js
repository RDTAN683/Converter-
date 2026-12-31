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
    if (!active) { if (!pasteList(text)) { input.value = text.trim(); update(); } }
  } catch {
    input.focus();
    feedback('Paste directly in the link box with Ctrl+V, Cmd+V or a long press.');
  }
};
function busy(value) {
  for (const el of [many, links, $('#addLink'), $('#pasteMany'), $('#clearMany'), input, $('#quality'), $('#platforms'), $('#clear'), $('#paste'), $('#inspect')]) el.disabled = value;
  controller.classList.toggle('busy', value);
  controller.querySelector('span').textContent = value ? 'Cancel' : many.checked ? 'Download all' : 'Download MP4';
}
async function api(path, method = 'GET', body) {
  const response = await fetch('/api/jobs' + path, {
    method, headers: {'Content-Type':'application/json', 'X-ClipDock':'1'},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(typeof data.detail === 'string' ? data.detail : 'Please check the video link.');
    error.status = response.status;
    throw error;
  }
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
  if (active?.batch) cancelBatch();
  else if (many.checked) startBatch();
  else submitJob(false);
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

// A batch uses the same single-video API, with at most two requests in flight.
const many = $('#multiple');
const links = $('#linkRows');
const batchLimit = 10;
let rows = [];

function splitLinks(text) {
  return text.trim().split(/\s+|[,;](?=https?:\/\/)/i)
    .map(url => url.replace(/[,;]$/, '')).filter(Boolean);
}
function fields() {
  return [...links.querySelectorAll('textarea')];
}
function resizeField(field) {
  if (!field.offsetWidth) return;
  field.style.height = 'auto';
  field.style.height = field.scrollHeight + 'px';
}
function setRows(values, focusIndex = 0) {
  if (!values.length) values = [''];
  while (links.children.length > values.length) links.lastElementChild.remove();
  values.forEach((value, index) => {
    const existing = links.children[index];
    if (existing) {
      existing.querySelector('textarea').value = value;
      return;
    }
    const row = document.createElement('div');
    const number = document.createElement('span');
    const field = document.createElement('textarea');
    const remove = document.createElement('button');
    const label = 'Link ' + (index + 1);
    number.textContent = index + 1;
    field.setAttribute('aria-label', label);
    field.rows = 1;
    field.spellcheck = false;
    field.placeholder = index ? 'Paste a video link' : 'Paste one or more links';
    field.value = value;
    if (!index) field.id = 'links';
    field.onpaste = event => {
      const list = splitLinks(event.clipboardData?.getData('text') || '');
      if (!list.length) return;
      const selectedAll = field.selectionStart === 0 && field.selectionEnd === field.value.length;
      const append = field.value.trim() && !selectedAll;
      if (list.length === 1 && (!append || !/^https?:\/\//i.test(list[0]))) return;
      event.preventDefault();
      const all = fields().map(f => f.value);
      const start = append ? index + 1 : index;
      all.splice(start, append ? 0 : 1, ...list);
      setRows(all, start + list.length - 1);
    };
    field.oninput = () => {
      const parts = splitLinks(field.value);
      if (parts.length > 1) {
        const all = fields().map(f => f.value);
        all.splice(index, 1, ...parts);
        setRows(all, index + parts.length - 1);
        return;
      }
      resizeField(field);
      countLinks();
      feedback();
    };
    field.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        const all = fields().map(f => f.value);
        all.splice(index + 1, 0, '');
        setRows(all, index + 1);
      }
    };
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove ' + label);
    remove.onclick = () => setRows(fields().filter(f => f !== field).map(f => f.value), index);
    row.append(number, field, remove);
    links.append(row);
  });
  fields().forEach(resizeField);
  fields()[Math.min(focusIndex, values.length - 1)].focus();
  countLinks();
  feedback();
}
$('#addLink').onclick = () => setRows([...fields().map(f => f.value), ''], fields().length);
new ResizeObserver(() => {
  for (const field of fields()) {
    if (field.offsetWidth !== field.lastWidth) {
      field.lastWidth = field.offsetWidth;
      resizeField(field);
    }
  }
}).observe(links);
function countLinks() {
  const list = fields().flatMap(field => splitLinks(field.value));
  const unique = [...new Set(list)];
  $('#count').textContent = unique.length + ' / ' + batchLimit;
  $('#duplicates').hidden = unique.length === list.length;
  $('#duplicates').textContent = (list.length - unique.length) + ' duplicate' + (list.length - unique.length === 1 ? '' : 's') + ' skipped';
  return unique;
}
function mode() {
  $('.entry').hidden = $('#platforms').hidden = many.checked;
  $('#batch').hidden = !many.checked;
  $('#results').hidden = !many.checked || !rows.length;
  if (many.checked && !fields().some(f => f.value.trim())) setRows([input.value.trim()]);
  if (many.checked) fields().forEach(resizeField);
  countLinks();
  $('#duplicates').hidden ||= !many.checked;
  feedback();
  busy(false);
  (many.checked ? fields()[0] : input).focus();
}
many.onchange = mode;

function pasteList(text) {
  const list = splitLinks(text);
  if (list.length < 2) return false;
  setRows(list);
  many.checked = true;
  mode();
  return true;
}
input.onpaste = event => {
  if (!active && pasteList(event.clipboardData?.getData('text') || '')) event.preventDefault();
};
$('#pasteMany').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (active || !many.checked) return;
    if (!text.trim()) throw new Error();
    const current = fields().map(f => f.value.trim()).filter(Boolean);
    setRows([...current, ...splitLinks(text)], current.length);
  } catch {
    feedback('Paste directly into a link row with Ctrl+V, Cmd+V or a long press.');
    fields()[0].focus();
  }
};
$('#clearMany').onclick = () => {
  rows = [];
  $('#queue').replaceChildren();
  $('#results').hidden = true;
  setRows([]);
};

function makeRow(url, index) {
  const li = document.createElement('li');
  const info = document.createElement('div');
  const title = document.createElement('strong');
  const note = document.createElement('small');
  const save = document.createElement('a');
  title.textContent = (index + 1) + '. ' + url;
  title.title = url;
  save.textContent = 'Save';
  save.download = '';
  save.hidden = true;
  info.append(title, note);
  li.append(info, save);
  $('#queue').append(li);
  const row = {url, save, set(state, message) {
    row.state = li.dataset.state = state;
    note.textContent = message;
  }};
  row.set('queued', 'Queued');
  return row;
}
function summary() {
  const count = state => rows.filter(row => row.state === state).length;
  const parts = [count('ready') + ' of ' + rows.length + ' ready'];
  for (const status of ['error', 'cancelled', 'expired']) {
    if (count(status)) parts.push(count(status) + ' ' + (status === 'error' ? 'failed' : status));
  }
  $('#batchSummary').textContent = parts.join(' · ');
  $('#retry').hidden = !!active || !count('error');
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const removeJob = path => api(path, 'DELETE').catch(() => {});
async function downloadRow(task, row) {
  let path;
  try {
    for (let attempt = 0; !task.cancelled; attempt++) {
      row.set('working', 'Checking link…');
      try {
        const job = await api('', 'POST', {url:row.url, quality:task.quality});
        path = '/' + job.id;
        if (task.cancelled) return removeJob(path);
        task.paths.add(path);
        row.set('working', 'Checking ' + job.platform + '…');
        break;
      } catch (error) {
        if (task.cancelled) return;
        if (error.status !== 429 || attempt >= 5) throw error;
        row.set('working', 'Waiting for a download slot…');
        await wait(3000);
      }
    }
    while (!task.cancelled) {
      await wait(1000);
      if (task.cancelled) return;
      const data = await api(path);
      if (task.cancelled) return;
      if (data.state === 'error') throw new Error(data.detail);
      if (data.state === 'ready') {
        const {width, height} = data.stats || {};
        row.set('ready', [width && height && width + ' × ' + height, fileSize(data.size)].filter(Boolean).join(' · '));
        task.paths.delete(path);
        row.save.href = '/api/jobs' + path + '/file';
        row.save.hidden = false;
        row.save.click();
        setTimeout(() => {
          row.save.hidden = true;
          row.set('expired', 'Save link expired');
          if (rows.includes(row)) summary();
        }, 295000);
        return;
      }
      if (data.state === 'downloading') row.set('working', 'Downloading… ' + data.detail);
      if (data.state === 'packaging') row.set('working', 'Preparing MP4…');
    }
  } catch (error) {
    if (!task.cancelled) {
      row.set('error', error.name === 'Error' ? error.message : 'Connection interrupted. Retry this link.');
      if (path) await removeJob(path);
    }
  } finally {
    task.paths.delete(path);
    if (active === task) summary();
  }
}
async function startBatch(retry = false) {
  if (active) return;
  feedback();
  if (!retry) {
    const list = countLinks();
    if (!list.length || list.length > batchLimit) {
      feedback('Enter 1 to 10 different links to start.', 'error');
      fields()[0].focus();
      return;
    }
    $('#queue').replaceChildren();
    rows = list.map(makeRow);
  }
  const pending = rows.filter(row => row.state === (retry ? 'error' : 'queued'));
  pending.forEach(row => row.set('queued', 'Queued'));
  const task = active = {batch:true, paths:new Set(), quality:$('#quality').value};
  $('#results').hidden = false;
  busy(true);
  summary();
  async function worker() {
    while (!task.cancelled && pending.length) await downloadRow(task, pending.shift());
  }
  await Promise.all([worker(), worker()]);
  if (active === task) {
    active = null;
    busy(false);
    summary();
  }
}
function cancelBatch() {
  active.cancelled = true;
  active.paths.forEach(removeJob);
  rows.filter(row => ['working','queued'].includes(row.state)).forEach(row => row.set('cancelled', 'Cancelled'));
  active = null;
  busy(false);
  summary();
}
$('#retry').onclick = () => startBatch(true);
