// static/js/zones.js — Zone data fetcher and renderer (ES module)
'use strict';

const FETCH_TIMEOUT_MS = 5000;
const AUTO_REFRESH_MS = 10000; // Refresh zones every 10 seconds

/**
 * Fetches zone data from the /zones endpoint.
 * Uses AbortController with a 5-second timeout.
 * @returns {Promise<Array>} Array of zone objects
 * @throws {Error} On network failure, HTTP error, invalid JSON, or timeout
 */
export async function fetchZones() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    // Use path relative to current location for Ingress compatibility
    const basePath = window.location.pathname.replace(/\/+$/, '');
    const url = basePath + '/zones';
    const response = await fetch(url, { signal: controller.signal });

    if (!response.ok) {
      throw new Error(`Failed to load zone data (HTTP ${response.status}).`);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('Received invalid data from the server.');
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Unable to connect to Sonos API. The request timed out.');
    }
    if (error.message.startsWith('Failed to load zone data') ||
        error.message.startsWith('Received invalid data')) {
      throw error;
    }
    throw new Error('Unable to connect to Sonos API. Check that the server is running.');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Returns a human-readable label for the playback state.
 */
function stateLabel(playbackState) {
  switch (playbackState) {
    case 'PLAYING': return 'Playing';
    case 'PAUSED_PLAYBACK': return 'Paused';
    default: return 'Stopped';
  }
}

const ICONS = {
  previous: 'M6 5h2.5v14H6zM19 5v14L9.5 12z',
  play: 'M7 4.5v15L20 12z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  next: 'M15.5 5H18v14h-2.5zM5 5v14l9.5-7z',
  note: 'M9 17.5A2.75 2.75 0 1 1 7 14.85V5l11-2v12.5a2.75 2.75 0 1 1-2-2.65V7.4L9 8.7z'
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.appendChild(path);
  return svg;
}

function showNotice(message) {
  const notice = document.getElementById('notice');
  if (notice) notice.textContent = message;
}

/**
 * Sends a command, e.g. sendCommand('Pause failed.', 'Kitchen', 'pause').
 */
async function sendCommand(failure, ...segments) {
  const basePath = window.location.pathname.replace(/\/+$/, '');
  try {
    const response = await fetch(basePath + '/' + segments.map(encodeURIComponent).join('/'));
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status === 'error') {
      throw new Error(body.error || `HTTP ${response.status}`);
    }
    showNotice('');
  } catch (error) {
    showNotice(`${failure} ${error.message}`);
  }
  // Give the speakers a moment to report their new state
  setTimeout(refreshZones, 800);
}

function iconButton(iconName, label, key, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-icon';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.setAttribute('data-key', key);
  button.appendChild(icon(iconName));
  button.addEventListener('click', onClick);
  return button;
}

function renderControls(player, playing) {
  const room = player.roomName;
  const controls = document.createElement('div');
  controls.className = 'player-controls';
  const button = (action, label, name = action) => iconButton(
    action, `${label} ${room}`, `${player.uuid}-${name}`,
    () => sendCommand(`${label} ${room} failed.`, room, action)
  );
  controls.appendChild(button('previous', 'Previous track in'));
  const toggle = playing ? button('pause', 'Pause', 'toggle') : button('play', 'Play', 'toggle');
  toggle.classList.add('btn-play');
  controls.appendChild(toggle);
  controls.appendChild(button('next', 'Next track in'));
  return controls;
}

function renderLevel(player, volume) {
  const wrapper = document.createElement('div');
  wrapper.className = 'player-level';

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.value = String(volume);
  slider.className = 'level';
  slider.style.setProperty('--level', `${volume}%`);
  slider.setAttribute('aria-label', `Volume ${player.roomName}`);
  slider.setAttribute('data-key', `${player.uuid}-volume`);

  const value = document.createElement('span');
  value.className = 'player-volume';
  value.textContent = `${volume}%`;

  slider.addEventListener('input', () => {
    adjusting = true;
    slider.style.setProperty('--level', `${slider.value}%`);
    value.textContent = `${slider.value}%`;
  });
  slider.addEventListener('change', () => {
    adjusting = false;
    sendCommand(`Volume change in ${player.roomName} failed.`, player.roomName, 'volume', slider.value);
  });

  wrapper.appendChild(slider);
  wrapper.appendChild(value);
  return wrapper;
}

function renderArt(track) {
  const art = document.createElement('div');
  art.className = 'player-art';
  art.appendChild(icon('note')); // stays visible when there is no cover
  const uri = track && track.absoluteAlbumArtUri;
  // Browsers block the speakers' plain http images on https pages
  if (uri && /^https?:/.test(uri) && !(window.location.protocol === 'https:' && uri.startsWith('http:'))) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove());
    img.src = uri;
    art.appendChild(img);
  }
  return art;
}

/**
 * Renders one room. Grouped rooms share the track and controls of the
 * coordinator, but keep their own volume.
 */
function renderPlayer(player, isCoordinator) {
  const state = player.state || {};
  const playing = state.playbackState === 'PLAYING';
  const track = state.currentTrack;

  const row = document.createElement('div');
  row.className = 'player-row' + (playing ? ' is-playing' : '') + (isCoordinator ? '' : ' is-member');
  row.setAttribute('data-player-uuid', player.uuid);
  row.appendChild(renderArt(isCoordinator ? track : null));

  const info = document.createElement('div');
  info.className = 'player-info';
  const name = document.createElement('div');
  name.className = 'player-name';
  const room = document.createElement('h3');
  room.className = 'player-room';
  room.textContent = player.roomName || 'Unknown room';
  const label = document.createElement('span');
  label.className = 'player-state';
  label.textContent = stateLabel(state.playbackState) + (state.mute ? ', muted' : '');
  name.appendChild(room);
  name.appendChild(label);
  info.appendChild(name);

  const trackLine = document.createElement('p');
  trackLine.className = 'player-track';
  const parts = track ? [track.title, track.artist, track.album].filter(Boolean) : [];
  trackLine.textContent = parts.length ? parts.join(', ') : 'No music selected';
  trackLine.title = trackLine.textContent;
  info.appendChild(trackLine);
  row.appendChild(info);

  if (isCoordinator) row.appendChild(renderControls(player, playing));
  row.appendChild(renderLevel(player, state.volume == null ? 0 : state.volume));
  return row;
}

function summary(zones) {
  const rooms = zones.flatMap((zone) => zone.members && zone.members.length ? zone.members : [zone.coordinator]);
  const playing = rooms.filter((room) => room && room.state && room.state.playbackState === 'PLAYING').length;
  if (playing === 0) return 'All rooms are quiet';
  if (playing === rooms.length) return 'Music in every room';
  return `Music in ${playing} of ${rooms.length} rooms`;
}

/**
 * Renders all zones into the given container, keeping keyboard focus.
 * @param {Array} zones - Array of zone objects
 * @param {HTMLElement} container - DOM element to render into
 */
export function renderZones(zones, container) {
  const focused = document.activeElement && container.contains(document.activeElement)
    ? document.activeElement.getAttribute('data-key') : null;
  container.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'rooms-header';
  const heading = document.createElement('h2');
  heading.textContent = summary(zones);
  header.appendChild(heading);

  const actions = document.createElement('div');
  actions.className = 'rooms-actions';
  for (const [text, action] of [['Pause all', 'pauseall'], ['Resume all', 'resumeall']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = text;
    button.setAttribute('data-key', action);
    button.addEventListener('click', () => sendCommand(`${text} failed.`, action));
    actions.appendChild(button);
  }
  header.appendChild(actions);
  container.appendChild(header);

  const list = document.createElement('div');
  list.className = 'panel';
  for (const zone of zones) {
    const group = document.createElement('div');
    group.className = 'zone';
    group.setAttribute('data-zone-uuid', zone.uuid);
    if (zone.coordinator) group.appendChild(renderPlayer(zone.coordinator, true));
    for (const member of zone.members || []) {
      if (zone.coordinator && member.uuid === zone.coordinator.uuid) continue;
      group.appendChild(renderPlayer(member, false));
    }
    list.appendChild(group);
  }
  container.appendChild(list);

  if (focused) {
    const again = Array.from(container.querySelectorAll('[data-key]'))
      .find((el) => el.getAttribute('data-key') === focused);
    if (again) again.focus();
  }
}

/**
 * Renders an error message with a retry button.
 * @param {string} message - Error message to display
 * @param {HTMLElement} container - DOM element to render into
 */
export function renderError(message, container) {
  container.innerHTML = '';

  const heading = document.createElement('h2');
  heading.textContent = 'Zones';
  container.appendChild(heading);

  const errorDiv = document.createElement('div');
  errorDiv.className = 'error-message';
  errorDiv.setAttribute('role', 'alert');

  const msg = document.createElement('p');
  msg.textContent = message;
  errorDiv.appendChild(msg);

  const retryBtn = document.createElement('button');
  retryBtn.className = 'btn btn-primary';
  retryBtn.textContent = 'Retry';
  retryBtn.setAttribute('aria-label', 'Retry loading zone data');
  retryBtn.addEventListener('click', () => loadZones());
  errorDiv.appendChild(retryBtn);

  container.appendChild(errorDiv);
}

/**
 * Renders a loading indicator.
 * @param {HTMLElement} container - DOM element to render into
 */
export function renderLoading(container) {
  container.innerHTML = '';

  const heading = document.createElement('h2');
  heading.textContent = 'Zones';
  container.appendChild(heading);

  const loadingDiv = document.createElement('div');
  loadingDiv.className = 'loading';
  loadingDiv.setAttribute('aria-live', 'polite');
  loadingDiv.textContent = 'Loading zones…';
  container.appendChild(loadingDiv);
}

/**
 * Renders an empty state message.
 * @param {HTMLElement} container - DOM element to render into
 */
export function renderEmpty(container) {
  container.innerHTML = '';

  const heading = document.createElement('h2');
  heading.textContent = 'Zones';
  container.appendChild(heading);

  const emptyDiv = document.createElement('div');
  emptyDiv.className = 'empty-message';

  const msg = document.createElement('p');
  msg.textContent = 'No speakers discovered yet. Make sure your Sonos system is on the same network.';
  emptyDiv.appendChild(msg);

  const refreshBtn = document.createElement('button');
  refreshBtn.className = 'btn btn-primary';
  refreshBtn.textContent = 'Refresh';
  refreshBtn.setAttribute('aria-label', 'Refresh zone data');
  refreshBtn.addEventListener('click', () => loadZones());
  emptyDiv.appendChild(refreshBtn);

  container.appendChild(emptyDiv);
}

/** Fixed order by room name, so rows do not jump when the state changes. */
function byRoomName(a, b) {
  const name = (zone) => (zone.coordinator && zone.coordinator.roomName) || '';
  return name(a).localeCompare(name(b));
}

function renderExample(zones) {
  const example = document.getElementById('example-url');
  const room = zones[0] && zones[0].coordinator && zones[0].coordinator.roomName;
  if (!example || !room) return;
  // Behind Home Assistant Ingress the page address is useless for automations
  const ingress = window.location.pathname.includes('/hassio_ingress/');
  const origin = ingress ? 'http://homeassistant.local:5005' : window.location.origin;
  example.textContent = `${origin}/${encodeURIComponent(room)}/play`;
}

let adjusting = false; // a volume slider is being dragged
let rendered = '';     // what is on screen, to skip needless re-renders

/**
 * Fetches the zones and updates the page. The loading state only shows when
 * there is nothing on screen yet.
 */
async function refreshZones() {
  const container = document.getElementById('zones');
  if (!container || adjusting) return;

  try {
    const zones = await fetchZones();
    if (adjusting) return;
    const signature = JSON.stringify(zones, (key, value) => key.startsWith('elapsedTime') ? undefined : value);
    if (signature === rendered) return;
    rendered = signature;

    if (!Array.isArray(zones) || zones.length === 0) {
      renderEmpty(container);
    } else {
      zones.sort(byRoomName);
      renderZones(zones, container);
      renderExample(zones);
    }
  } catch (error) {
    rendered = '';
    renderError(error.message, container);
  }
}

function loadZones() {
  rendered = '';
  renderLoading(document.getElementById('zones'));
  return refreshZones();
}

// Initialize on page load and start auto-refresh
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    loadZones();
    setInterval(() => { if (!document.hidden) refreshZones(); }, AUTO_REFRESH_MS);
  });
}
