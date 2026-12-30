import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { readScene, writeScene } from '../src/sceneLink.ts';

const opening = {
  part: '',
  detail: undefined,
  view: undefined,
  lens: 'fe2070g',
  look: 'silver',
  explode: false,
};

test('the opening scene keeps the address clean and unrelated parameters intact', () => {
  assert.deepEqual(readScene(''), opening);
  assert.equal(writeScene(opening, ''), '');
  assert.equal(writeScene(opening, '?part=lcd&utm_source=x&explode=1'), '?utm_source=x');
});

test('a scene survives the round trip through its link', () => {
  for (const patch of [
    { part: 'lcd', look: 'lineart' },
    { part: 'fe40g', detail: 'glass', lens: 'fe40g', look: 'black' },
    { part: 'sensor', view: 'rear', lens: 'none' },
    { view: 'top', lens: 'cap', explode: true },
  ]) {
    const scene = { ...opening, ...patch };
    assert.deepEqual(readScene(writeScene(scene, '')), scene);
  }
});

test('unknown values fall back to the opening scene', () => {
  assert.deepEqual(
    readScene('?part=flash&detail=glass&view=inside&lens=constructor&look=pink&explode=yes'),
    opening,
  );
  assert.equal(readScene('?part=lcd&detail=glass').detail, undefined);
});
