// API console: turns docs/openapi.yaml into runnable commands (ES module)

const RESULT_LIMIT = 50000;

/**
 * Encodes one path segment. ":" and "+" stay readable because handlers such as
 * spotify (spotify:track:...) and volume (+5) use the raw value.
 */
export function encodeSegment(value) {
  return encodeURIComponent(value).replace(/%3A/g, ':').replace(/%2B/g, '+');
}

/**
 * Splits a spec path into parts: { text } or, for parameters, { name, value }.
 */
export function pathParts(path, values) {
  return path.split(/(\{\w+\})/).filter(Boolean).map((part) => {
    const match = /^\{(\w+)\}$/.exec(part);
    return match ? { name: match[1], value: values[match[1]] || '' } : { text: part };
  });
}

export function buildPath(path, values) {
  return pathParts(path, values)
    .map((part) => part.text || (part.value ? encodeSegment(part.value) : `{${part.name}}`))
    .join('');
}

/**
 * Address to use outside this page. The Ingress address only works inside
 * Home Assistant, so point to the add-on's own port there.
 */
export function apiOrigin(location) {
  if (!location.pathname.includes('/hassio_ingress/')) return location.origin;
  const host = location.hostname.endsWith('.nabu.casa') ? 'homeassistant.local' : location.hostname;
  return `http://${host}:5005`;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value; else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

function icon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
const COPY_ICON = 'M8 3h11a2 2 0 0 1 2 2v11h-2V5H8zM5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm0 2v10h9V9z';
const DONE_ICON = 'M9.5 18.5 3 12l1.75-1.75 4.75 4.75L19.25 5.25 21 7z';

async function getJson(path) {
  const response = await fetch('..' + path);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // The add-on is usually opened over http, where the clipboard API is missing
  const area = el('textarea', { value: text, className: 'visually-hidden' });
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('copy failed');
}

const choices = { rooms: [], favorites: [], playlists: [] };
const operations = [];
let room = '';

function announce(message) {
  document.getElementById('live').textContent = message;
}

/** Input for one parameter: a list when the possible values are known. */
function renderInput(param) {
  const known = param.schema.enum || choices[param['x-source']];
  if (known && known.length) {
    const select = el('select', { className: 'field', name: param.name, required: true });
    if (!param.schema.enum) select.append(el('option', { value: '', textContent: 'Choose…' }));
    for (const value of known) select.append(el('option', { value, textContent: value }));
    return select;
  }
  const input = el('input', {
    className: 'field', name: param.name, required: true, autocomplete: 'off',
    type: param.schema.type === 'integer' ? 'number' : 'text',
    placeholder: `${param.example}`
  });
  if (param.schema.minimum !== undefined) input.min = param.schema.minimum;
  if (param.schema.maximum !== undefined) input.max = param.schema.maximum;
  return input;
}

const LABELS = { otherRoom: 'Other room', uri: 'URI', id: 'ID' };
const labelFor = (name) => LABELS[name] || name[0].toUpperCase() + name.slice(1);

function renderOperation(path, spec) {
  const params = (spec.parameters || []).filter((param) => param.name !== 'room');
  const fields = el('div', { className: 'op-params', hidden: params.length === 0 });
  const code = el('code', { className: 'op-path' });
  const run = el('button', { className: 'btn', type: 'submit', textContent: 'Run' });
  const copy = el('button', { className: 'btn-icon', type: 'button', title: 'Copy address' }, icon(COPY_ICON));
  run.setAttribute('aria-label', `Run ${spec.summary}`);
  copy.setAttribute('aria-label', `Copy address of ${spec.summary}`);
  const form = el('form', { className: 'op-form' }, fields, el('div', { className: 'op-run' }, code, copy, run));
  const result = el('div', { className: 'op-result', hidden: true });
  const element = el('article', { className: 'op' },
    el('div', { className: 'op-about' },
      el('h4', { textContent: spec.summary }), el('p', { textContent: spec.description })),
    form, result);

  const values = () => ({ room, ...Object.fromEntries(new FormData(form)) });
  const showPath = () => {
    code.replaceChildren(...pathParts(path, values()).map((part) => {
      if (part.text) return part.text;
      if (part.value) return encodeSegment(part.value);
      return el('span', { className: 'is-missing', textContent: `{${part.name}}` });
    }));
  };
  // Rebuilt when rooms, favorites or playlists arrive; keeps what was entered
  const showFields = () => {
    const before = values();
    fields.replaceChildren(...params.map((param) => {
      const input = renderInput(param);
      input.title = param.description;
      if (before[param.name]) input.value = before[param.name];
      return el('label', {}, labelFor(param.name), input);
    }));
    showPath();
  };
  const ready = () => {
    if (path.includes('{room}') && !room) {
      const first = document.querySelector('#rooms input');
      if (first) first.focus();
      announce('Choose a room first.');
      return false;
    }
    return form.reportValidity();
  };

  form.addEventListener('input', showPath);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!ready()) return;
    run.disabled = true;
    const started = performance.now();
    let ok = false;
    let status;
    let body;
    try {
      const response = await fetch('..' + buildPath(path, values()));
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      ok = response.ok && !(data && data.status === 'error');
      status = `${ok ? 'Done' : 'Failed'} (HTTP ${response.status}, ${Math.round(performance.now() - started)} ms)`;
      body = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
      if (body.length > RESULT_LIMIT) body = `${body.slice(0, RESULT_LIMIT)}\n… shortened, open the address to see everything`;
    } catch {
      status = 'No connection to the server. Check that the add-on is running.';
      body = '';
    }
    run.disabled = false;
    result.hidden = false;
    result.replaceChildren(
      el('p', { className: ok ? 'is-ok' : 'is-error', textContent: status }),
      el('pre', { textContent: body, hidden: !body, tabIndex: 0 }));
    announce(`${spec.summary}: ${status}`);
  });
  copy.addEventListener('click', async () => {
    if (!ready()) return;
    try {
      await copyText(apiOrigin(window.location) + buildPath(path, values()));
      copy.replaceChildren(icon(DONE_ICON));
      copy.classList.add('is-copied');
      announce('Address copied');
    } catch {
      window.prompt('Copy this address:', apiOrigin(window.location) + buildPath(path, values()));
    }
    setTimeout(() => {
      copy.replaceChildren(icon(COPY_ICON));
      copy.classList.remove('is-copied');
    }, 2000);
  });

  showFields();
  operations.push({ element, showPath, showFields, params, text: `${spec.summary} ${spec.description} ${path}`.toLowerCase() });
  return element;
}

function renderOperations(spec) {
  const container = document.getElementById('operations');
  container.replaceChildren(...spec.tags.map((tag) => el('section', { className: 'op-group', id: `commands-${tag.name}` },
    el('h3', { textContent: tag['x-displayName'] || tag.name }),
    el('p', { textContent: tag.description }),
    el('div', { className: 'panel' }, ...Object.entries(spec.paths)
      .filter(([, item]) => item.get && item.get.tags[0] === tag.name)
      .map(([path, item]) => renderOperation(path, item.get))))));
  document.getElementById('categories').replaceChildren(...spec.tags.map((tag) =>
    el('a', { href: `#commands-${tag.name}`, textContent: tag['x-displayName'] || tag.name })));
}

function applyFilter() {
  const words = document.getElementById('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  let visible = 0;
  for (const operation of operations) {
    const match = words.every((word) => operation.text.includes(word));
    operation.element.hidden = !match;
    if (match) visible++;
  }
  for (const group of document.querySelectorAll('.op-group')) {
    group.hidden = !group.querySelector('.op:not([hidden])');
    const link = document.querySelector(`#categories a[href="#${group.id}"]`);
    if (link) link.hidden = group.hidden;
  }
  document.getElementById('no-match').hidden = visible > 0;
}

function selectRoom(name) {
  room = name;
  const url = new URL(window.location);
  if (name) url.searchParams.set('room', name); else url.searchParams.delete('room');
  window.history.replaceState(null, '', url);
  operations.forEach((operation) => operation.showPath());
}

function renderRooms(rooms) {
  const container = document.getElementById('rooms');
  const wanted = new URL(window.location).searchParams.get('room');
  if (rooms.length === 0) {
    // Discovery can take a moment or fail; commands still work with a typed name
    const input = el('input', { className: 'field', placeholder: 'No rooms found. Type a room name', value: wanted || '' });
    input.setAttribute('aria-label', 'Room name');
    input.addEventListener('input', () => selectRoom(input.value.trim()));
    container.replaceChildren(input);
    selectRoom(input.value);
    return;
  }
  const selected = rooms.find((r) => r.name === wanted) || rooms.find((r) => r.playing) || rooms[0];
  container.replaceChildren(...rooms.map((r) => {
    const input = el('input', { type: 'radio', name: 'room', value: r.name, checked: r === selected });
    input.addEventListener('change', () => selectRoom(r.name));
    return el('label', { className: 'room-option' + (r.playing ? ' is-playing' : '') },
      input, el('span', {}, r.name, r.playing ? el('b', { className: 'visually-hidden', textContent: ', playing' }) : ''));
  }));
  selectRoom(selected.name);
}

async function loadRooms() {
  try {
    const zones = await getJson('/zones');
    return zones.flatMap((zone) => zone.members)
      .map((member) => ({ name: member.roomName, playing: member.state.playbackState === 'PLAYING' }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

async function start() {
  document.getElementById('filter').addEventListener('input', applyFilter);
  const sources = {
    rooms: loadRooms().then((rooms) => { renderRooms(rooms); return rooms.map((r) => r.name); }),
    favorites: getJson('/favorites'),
    playlists: getJson('/playlists')
  };
  // Without a list the parameter stays a text field
  for (const promise of Object.values(sources)) promise.catch(() => {});

  try {
    const response = await fetch('./openapi.yaml');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderOperations(window.jsyaml.load(await response.text()));
  } catch (error) {
    document.getElementById('operations').replaceChildren(
      el('p', { className: 'error-message', textContent: `The command list could not be loaded (${error.message}). Reload the page.` }));
    return;
  }
  applyFilter();

  for (const [name, promise] of Object.entries(sources)) {
    promise.then((values) => {
      choices[name] = values;
      operations.filter((op) => op.params.some((param) => param['x-source'] === name)).forEach((op) => op.showFields());
    }).catch(() => {});
  }
}

if (typeof document !== 'undefined') start();
