import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import http from 'node:http';

/**
 * A Sonos Boost can report every other player as an "orphan" group with an
 * empty Coordinator. When it was the first device to answer discovery, every
 * player ended up without coordinator and all playback actions failed.
 */

const require = createRequire(import.meta.url);
const ssdp = require('sonos-discovery/lib/sonos-ssdp');
const logger = require('sonos-discovery/lib/helpers/logger');
const SonosSystem = require('sonos-discovery');

const BOOST = '192.0.2.1';
const KITCHEN = '192.0.2.2';

const member = (uuid, name, ip, extra = '') =>
  `<ZoneGroupMember UUID="${uuid}" Location="http://${ip}:1400/xml/device_description.xml" ZoneName="${name}"${extra}/>`;
const group = (coordinator, members) =>
  `<ZoneGroup Coordinator="${coordinator}" ID="x:1">${members}</ZoneGroup>`;

const boostGroup = group('RINCON_BOOST', member('RINCON_BOOST', 'Boost', BOOST, ' Invisible="1"'));
const kitchen = member('RINCON_K', 'Kitchen', KITCHEN);
const office = member('RINCON_O', 'Office', '192.0.2.3');

const orphaned = `<ZoneGroups>${boostGroup}${group('', kitchen)}${group('', office)}</ZoneGroups>`;
const healthy = `<ZoneGroups>${boostGroup}${group('RINCON_K', kitchen + office)}</ZoneGroups>`;
const partial = `<ZoneGroups>${group('RINCON_K', kitchen)}${group('', office)}</ZoneGroups>`;

let requests;
let system;

// Replaces the network: answers all outgoing requests and records them.
function fakeRequest(options, callback) {
  const client = new EventEmitter();
  client.setTimeout = () => {};
  client.write = () => {};
  client.end = () => {
    requests.push({ method: options.method, host: options.host, path: options.path });
    if (options.method === 'POST') return; // SOAP calls are irrelevant here, leave them pending
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = { sid: `uuid:sub-${options.host}` };
    res.socket = { address: () => ({ address: '127.0.0.1' }) };
    setImmediate(() => { callback(res); setImmediate(() => res.emit('end')); });
  };
  return client;
}

const topologyCalls = (method) => requests
  .filter((r) => r.method === method && r.path === '/ZoneGroupTopology/Event')
  .map((r) => r.host);

let realRequest;

function notify(uuid, xml) {
  const escaped = xml.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const body = `<e:propertyset><e:property><ZoneGroupState>${escaped}</ZoneGroupState></e:property></e:propertyset>`;
  const port = Number(new URL(system.testEndpoint).port);
  return new Promise((resolve, reject) => {
    const req = realRequest({ host: '127.0.0.1', port, method: 'NOTIFY', headers: { sid: `uuid:${uuid}_sub1` } }, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', reject);
    req.end(body);
  });
}

beforeEach(async () => {
  requests = [];
  realRequest = http.request;
  const servers = [];
  const realCreate = http.createServer;
  vi.spyOn(http, 'createServer').mockImplementation((...args) => {
    const server = realCreate(...args);
    servers.push(server);
    return server;
  });
  vi.spyOn(http, 'request').mockImplementation(fakeRequest);
  vi.spyOn(ssdp, 'start').mockImplementation(() => {});
  vi.spyOn(ssdp, 'stop').mockImplementation(() => {});
  vi.spyOn(logger, 'warn').mockImplementation(() => {});

  system = new SonosSystem({});
  ssdp.emit('found', { ip: BOOST, location: `http://${BOOST}:1400/xml/device_description.xml` });
  await vi.waitFor(() => expect(topologyCalls('SUBSCRIBE')).toEqual([BOOST]));
  system.testEndpoint = `http://127.0.0.1:${servers[0].address().port}/`;
  system.testServer = servers[0];
});

afterEach(() => {
  system.dispose();
  system.testServer.close();
  ssdp.removeAllListeners();
  vi.restoreAllMocks();
});

describe('topology source without coordinators', () => {
  it('moves on to a listed player and uses its topology', async () => {
    await notify('RINCON_BOOST', orphaned);
    await vi.waitFor(() => expect(topologyCalls('SUBSCRIBE')).toEqual([BOOST, KITCHEN]));
    await vi.waitFor(() => expect(topologyCalls('UNSUBSCRIBE')).toEqual([BOOST]));
    expect(system.zones).toEqual([]);

    await notify('RINCON_K', healthy);
    await vi.waitFor(() => expect(system.players).toHaveLength(2));
    expect(system.getPlayer('Office').coordinator.roomName).toBe('Kitchen');

    // A late event from the Boost must not overwrite the good topology
    await notify('RINCON_BOOST', orphaned);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(system.getPlayer('Office').coordinator.roomName).toBe('Kitchen');
    expect(topologyCalls('SUBSCRIBE')).toEqual([BOOST, KITCHEN]);
  });

  it('lets a single orphaned player coordinate itself', async () => {
    await notify('RINCON_K', partial);
    await vi.waitFor(() => expect(system.players).toHaveLength(2));
    expect(system.getPlayer('Office').coordinator).toBe(system.getPlayer('Office'));
    expect(system.zones.map((z) => z.uuid)).toEqual(['RINCON_K', 'RINCON_O']);
    expect(topologyCalls('SUBSCRIBE')).toEqual([BOOST]);
  });

  it('falls back to self-coordination when every source is orphaned', async () => {
    await notify('RINCON_BOOST', orphaned);
    await vi.waitFor(() => expect(topologyCalls('SUBSCRIBE')).toHaveLength(2));
    await notify('RINCON_K', orphaned);
    await vi.waitFor(() => expect(topologyCalls('SUBSCRIBE')).toHaveLength(3));
    await notify('RINCON_O', orphaned);
    await vi.waitFor(() => expect(system.players).toHaveLength(2));
    system.players.forEach((p) => expect(p.coordinator).toBe(p));
  });
});
