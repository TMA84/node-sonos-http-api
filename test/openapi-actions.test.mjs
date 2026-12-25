import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import HttpAPI from '../lib/sonos-http-api.js';

/**
 * The API console offers every path of the spec as a runnable command. The spec
 * used to list actions that never existed (group, equalizer).
 */
const spec = yaml.load(readFileSync('static/docs/openapi.yaml', 'utf-8'));

const api = new HttpAPI(new EventEmitter(), { port: 0, webroot: './static' });
const registered = new Set();
api.registerAction = (name) => registered.add(name);
await api.init();

describe('OpenAPI spec matches the server', () => {
  it.each(Object.keys(spec.paths))('%s is served by a registered action', (path) => {
    const segments = path.split('/').slice(1);
    const action = segments[0] === '{room}' ? segments[1] : segments[0];
    expect(registered.has(action)).toBe(true);
  });

  it.each(Object.entries(spec.paths))('%s declares exactly the parameters in its path', (path, item) => {
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    expect((item.get.parameters || []).map((p) => p.name)).toEqual(inPath);
    expect(spec.tags.map((t) => t.name)).toContain(item.get.tags[0]);
  });
});
