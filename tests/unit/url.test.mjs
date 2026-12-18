// The address: what it carries, and what is written back into it.
import test from 'node:test';
import assert from 'node:assert/strict';

// The module reads the address once, when it is loaded: give it one first.
const written = [];
globalThis.location = { hash: '#map=12/46.02/7.75/0/50&area=abc&where=downhill%20AND%20lit&mode=steepness', pathname: '/site/', search: '' };
globalThis.history = { state: null, replaceState(state, title, url) { written.push(url); location.hash = url.startsWith('#') ? url : ''; } };
const { parse, format, initial, cameraGiven, openedAs, writeState, keep, fragmentFor } = await import('../../web/js/core/url.js');
const { MODES, DEFAULT, chosen } = await import('../../web/js/modes.js');

test('an address is read without its camera, values decoded', () => {
  assert.deepEqual(parse('#map=12/46/7&tab=route&where=a%20%3D%20b&broken=%E0%A4%A'), { tab: 'route', where: 'a = b' });
  assert.deepEqual(parse(''), {});
  assert.deepEqual({ ...initial }, { area: 'abc', where: 'downhill AND lit', mode: 'steepness' });
  assert.equal(cameraGiven, true);
});

test('an address is written with the camera kept and empty values left out', () => {
  assert.equal(format('#map=12/46/7&area=old', { tab: 'runs', area: null, where: '', run: 'a b' }), 'map=12/46/7&tab=runs&run=a%20b');
  assert.equal(format('', {}), '');
});

test('a name that is no mode opens the default one: so does an address from before there were modes', () => {
  assert.equal(chosen('steepness'), DEFAULT);
  assert.equal(chosen(undefined), DEFAULT);
  assert.equal(chosen('toString'), DEFAULT);
  for (const id of Object.keys(MODES)) assert.equal(chosen(id), id);
});

test('until the mode has said what it shows, what the address was opened with stays', () => {
  keep('sql', null);
  assert.equal(written.length, 0, 'nothing to say: nothing written');
  keep('sql', 'SELECT 1');
  assert.equal(written.at(-1), '#map=12/46.02/7.75/0/50&area=abc&where=downhill%20AND%20lit&mode=steepness&sql=SELECT%201');
  writeState({ tab: 'runs', colour: 'sun' });
  assert.equal(written.at(-1), '#map=12/46.02/7.75/0/50&tab=runs&colour=sun&sql=SELECT%201');
});

test('what the page keeps for itself stays when the mode writes again, and the mode is named when it is not the default', () => {
  writeState({ tab: null });
  assert.equal(written.at(-1), '#map=12/46.02/7.75/0/50&sql=SELECT%201');
  openedAs('other');
  keep('sql', null);
  assert.equal(written.at(-1), '#map=12/46.02/7.75/0/50&mode=other');
  openedAs(null);
  writeState({});
  assert.equal(written.at(-1), '#map=12/46.02/7.75/0/50');
});

test('another mode opens on the same part of the map, with nothing else carried over', () => {
  location.hash = '#map=9/46.5/8/10/30&area=abc&colour=sun&sql=x';
  assert.equal(fragmentFor('other'), 'map=9/46.5/8/10/30&mode=other');
  assert.equal(fragmentFor(null), 'map=9/46.5/8/10/30');
});

test('what the page keeps for every mode goes along to another one, and is written like the rest', () => {
  location.hash = '#map=9/46.5/8/10/30&area=abc';
  keep('base', 'topo', { everyMode: true });
  assert.equal(written.at(-1), '#map=9/46.5/8/10/30&base=topo');
  assert.equal(fragmentFor('other'), 'map=9/46.5/8/10/30&mode=other&base=topo');
  keep('sql', 'SELECT 2');
  assert.equal(fragmentFor(null), 'map=9/46.5/8/10/30&base=topo');
  keep('base', null, { everyMode: true });
  assert.equal(fragmentFor('other'), 'map=9/46.5/8/10/30&mode=other');
  keep('sql', null);
});
