import test from 'node:test';
import assert from 'node:assert/strict';
import { publicMediaBaseUrl } from '../src/media-config.js';

test('public media URLs require HTTPS outside the test environment', () => {
  assert.equal(publicMediaBaseUrl('https://media.example.test/', 'production'), 'https://media.example.test');
  assert.equal(publicMediaBaseUrl('http://media.example.test', 'production'), null);
  assert.equal(publicMediaBaseUrl('http://127.0.0.1:8889', 'production'), null);
});

test('test media URLs may use HTTP only on loopback', () => {
  assert.equal(publicMediaBaseUrl('http://127.0.0.1:8889/', 'test'), 'http://127.0.0.1:8889');
  assert.equal(publicMediaBaseUrl('http://localhost:8889', 'test'), 'http://localhost:8889');
  assert.equal(publicMediaBaseUrl('http://[::1]:8889', 'test'), 'http://[::1]:8889');
  assert.equal(publicMediaBaseUrl('http://media.example.test', 'test'), null);
  assert.equal(publicMediaBaseUrl('http://127.0.0.1.example.test', 'test'), null);
  assert.equal(publicMediaBaseUrl('http://user:pass@127.0.0.1:8889', 'test'), null);
  assert.equal(publicMediaBaseUrl('http://127.0.0.1:8889/?token=secret', 'test'), null);
});
