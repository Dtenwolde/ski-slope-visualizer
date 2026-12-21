import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmt, degrees, between } from '../../web/js/core/util.js';

test('fmt writes a number with its thousands, and what is not one as a dash', () => {
  assert.equal(fmt(2743), '2,743');
  assert.equal(fmt(7.04, 1), '7.0');
  assert.equal(fmt(null), '–');
  assert.equal(fmt('x'), '–');
});

test('fmt does not write a zero with a minus', () => {
  assert.equal(fmt(-0.3), '0');
  assert.equal(fmt(-0.04, 1), '0.0');
  assert.equal(fmt(-0.5, 1), '-0.5');
  assert.equal(fmt(-1), '-1');
});

test('degrees and between write temperatures with a real minus sign', () => {
  assert.equal(degrees(-4), '−4 °C');
  assert.equal(degrees(-0.2), '0 °C');
  assert.equal(degrees(null), '–');
  assert.equal(between(-12, -5), '−12 to −5');
  assert.equal(between(-6, -0.4), '−6 to 0');
  assert.equal(between(null, 3), '–');
});
