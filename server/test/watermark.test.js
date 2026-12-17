import test from 'node:test';
import assert from 'node:assert/strict';
import { formatViewerWatermark, randomWatermarkPosition } from '../web/watermark.js';

test('viewer watermark includes the account identity and current date', () => {
  const value = formatViewerWatermark('parent@example.test', new Date('2026-12-15T10:30:00Z'), 'Asia/Ho_Chi_Minh');
  assert.match(value, /^parent@example\.test · /);
  assert.match(value, /2026/);
  assert.match(value, /17:30/);
});

test('viewer watermark uses UTC when configured by the school', () => {
  const value = formatViewerWatermark('parent@example.test', new Date('2026-12-15T10:30:00Z'), 'UTC');
  assert.match(value, /10:30/);
});

test('watermark placement stays fully inside the video area', () => {
  const samples = [0.99, 0.99];
  const position = randomWatermarkPosition(640, 360, 180, 24, () => samples.shift());
  assert.deepEqual(position, { x: 456, y: 333 });
});

test('watermark placement handles a small video and invalid random samples', () => {
  const position = randomWatermarkPosition(80, 30, 200, 40, () => Number.NaN);
  assert.deepEqual(position, { x: 0, y: 0 });
});
