'use strict';
const path = require('path');
const util = require('util');
const requireDir = require('./helpers/require-dir');
const ssdp = require('./sonos-ssdp');
const request = require('./helpers/request');
const NotificationListener = require('./NotificationListener');
const Player = require('./models/Player');
const Subscriber = require('./Subscriber');
const EventEmitter = require('events').EventEmitter;
const soap = require('./helpers/soap');
const parseServices = require('./helpers/parse-services');
const UnknownServiceError = require('./errors/unknown-service');
const logger = require('./helpers/logger');

function isVisible(member) {
  // If a member has the attribute invisible == 1, it is either a
  // BRIDGE, BOOST, SUB or a right channel stereo pair
  if (Array.isArray(member)) {
    return member.some(x => x.invisible !== '1');
  }

  return member.invisible !== '1';
}

function toArray(value) {
  return Array.isArray(value) ? value : [value];
}

function SonosSystem(settings) {
  settings = Object.assign({}, settings);
  let _this = this;
  let listener;
  let playerCache = {};
  let subCache = {};
  // UUIDs of devices whose view of the topology turned out to be unusable
  let rejectedSources = new Set();
  restart();

  function queueChange(uuid) {
    let player = _this.getPlayerByUUID(uuid);
    if (player && player.uuid) {
      _this.emit('queue-change', player);
    }
  }

  function listChange(type) {
    _this.emit('list-change', type);
  }

  function tryGet(cache, Type, member) {
    if (cache[member.uuid]) {
      return cache[member.uuid];
    }

    cache[member.uuid] = new Type(member, listener, _this);

    const channelMapSet = member.channelmapset || member.htsatchanmapset;
    cache[member.uuid].hasSub = /:SW/.test(channelMapSet);

    return cache[member.uuid];
  }

  function getPlayers(members) {
    if (members instanceof Array === false) {
      // single item
      const player = tryGet(playerCache, Player, members);
      return [player];
    }

    // Find normal players
    let players = members
      .filter((member) => {
        return isVisible(member);
      })
      .map((member) => {
        return tryGet(playerCache, Player, member);
      });

    return players;
  }

  // A device that lost contact with the household (seen with a Sonos Boost)
  // reports every other player as an "orphan" group without coordinator.
  // Returns true if we moved on to one of the players it listed instead.
  function switchTopologySource(uuid, visibleZones) {
    if (visibleZones.length === 0 || visibleZones.some((zone) => zone.$attrs.coordinator)) {
      return false;
    }

    const candidates = visibleZones
      .reduce((all, zone) => all.concat(toArray(zone.zonegroupmember)), [])
      .filter((member) => isVisible(member) && member.location &&
        member.uuid !== uuid && !rejectedSources.has(member.uuid));

    if (candidates.length === 0) return false;

    rejectedSources.add(uuid);
    const next = candidates[0];
    logger.warn(`${uuid} reports a topology without coordinators, using ${next.zonename} (${next.uuid}) instead`);
    _this.subscriber.dispose();
    subscribeToTopology(new URL(next.location).hostname);
    return true;
  }

  function topologyChange(uuid, topology) {
    // Late notification from a source we already moved away from
    if (rejectedSources.has(uuid)) return;

    const visibleZones = topology.filter((zone) => isVisible(zone.zonegroupmember));
    if (switchTopologySource(uuid, visibleZones)) return;

    let players = [];

    let zones = visibleZones
      .map((zone) => {
        let members = getPlayers(zone.zonegroupmember);
        Array.prototype.push.apply(players, members);

        // fix coordinator for members. The reported one can be empty or unknown
        // (orphaned player), never leave members without a coordinator.
        let coordinator = playerCache[zone.$attrs.coordinator] || members[0];
        members.forEach((member) => {
          member.coordinator = coordinator;
        });

        return {
          coordinator,
          members,
          uuid: zone.$attrs.coordinator || coordinator.uuid,
          id: zone.$attrs.id
        };
      });

    _this.zones = zones;
    _this.players = players;

    _this.emit('topology-change', zones);

    // Update available services
    const anyPlayer = _this.getAnyPlayer();
    soap.invoke(`${anyPlayer.baseUrl}/MusicServices/Control`, soap.TYPE.ListAvailableServices)
      .then(soap.parse)
      .then(parseServices)
      .then((availableServices) => {
        if (!Object.keys(_this.availableServices).length) {
          setImmediate(() => _this.emit('initialized'));
        }

        _this.availableServices = availableServices;
      });
  }

  function subscribeToTopology(ip) {
    logger.debug(`Subscribing to player ${ip} for topology events`);
    const subscriber = new Subscriber(`http://${ip}:1400/ZoneGroupTopology/Event`, listener.endpoint());
    _this.subscriber = subscriber;
    subscriber.once('dead', (err) => {
      if (_this.subscriber !== subscriber) return;
      logger.error(err);
      subscriber.dispose();
      restart();
    });
  }

  function init(info) {
    if (settings.household && info.household !== settings.household) {
      ssdp.once('found', init);
      return;
    }

    ssdp.stop();

    request({
      uri: info.location,
      method: 'GET',
      type: 'stream'
    })
      .then((res) => {
        _this.localEndpoint = res.socket.address().address;
        listener = new NotificationListener(_this.localEndpoint);
        listener.on('queue-change', queueChange);
        listener.on('list-change', listChange);
        listener.on('topology', topologyChange);
        listener.on('listening', () => subscribeToTopology(info.ip));
      })
      .catch((e) => {
        console.error(e);
      });
  }

  function restart() {
    _this.localEndpoint = '0.0.0.0';
    _this.players = [];
    _this.zones = [];
    _this.availableServices = {};
    listener = undefined;
    playerCache = {};
    subCache = {};
    rejectedSources = new Set();
    ssdp.start();
    ssdp.once('found', init);
  }
}

// This needs to be before all prototype methods!
util.inherits(SonosSystem, EventEmitter);

SonosSystem.prototype.getPlayer = function getPlayer(name) {
  return this.players.find((player) => player.roomName.toLowerCase() === name.toLowerCase());
};

SonosSystem.prototype.getPlayerByUUID = function getPlayerByUUID(uuid) {
  return this.players.find((player) => player.uuid === uuid);
};

let playerIndex = 0;

SonosSystem.prototype.getAnyPlayer = function getAnyPlayer() {
  return this.players[playerIndex++ % this.players.length];
};

SonosSystem.prototype.dispose = function dispose() {
  if (this.subscriber && this.subscriber.dispose) this.subscriber.dispose();
  this.players.forEach(player => {
    if (player.sub && player.sub.dispose) player.sub.dispose();
    if (player.dispose) player.dispose();
  });
};

SonosSystem.prototype.getServiceId = function getServiceId(serviceName) {
  if (!this.availableServices[serviceName]) {
    throw new UnknownServiceError(serviceName);
  }

  return this.availableServices[serviceName].id;
};

SonosSystem.prototype.getServiceType = function getServiceType(serviceName) {
  if (!this.availableServices[serviceName]) {
    throw new UnknownServiceError(serviceName);
  }

  return this.availableServices[serviceName].type;
};

requireDir(path.join(__dirname, '/prototypes/SonosSystem'), (proto) => {
  SonosSystem.prototype[proto.name] = proto;
});

module.exports = SonosSystem;
