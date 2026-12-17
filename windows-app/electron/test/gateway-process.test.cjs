'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { drainChildOutput, stopChildProcess } = require('../gateway-process.cjs');

class FakeChild extends EventEmitter {
  exitCode = null;
  signals = [];
  constructor(onKill) { super(); this.onKill = onKill; }
  kill(signal) { this.signals.push(signal ?? 'default'); this.onKill?.(this, signal); return true; }
}

test('gateway keeps consuming child stdout after startup listeners are removed', () => {
  const stdout = new EventEmitter(); const stderr = new EventEmitter();
  drainChildOutput({ stdout, stderr });
  const startupListener = () => {};
  stdout.on('data', startupListener);
  stdout.removeListener('data', startupListener);
  assert.equal(stdout.listenerCount('data'), 1, 'the persistent output drain remains after startup parsing ends');
  assert.equal(stderr.listenerCount('data'), 1, 'stderr is drained for the full process lifetime too');
  stdout.emit('data', Buffer.alloc(1024 * 1024));
  stderr.emit('data', Buffer.alloc(1024 * 1024));
});

test('gateway shutdown waits for the child process to exit after a normal stop', async () => {
  const child = new FakeChild((process) => setTimeout(() => {
    process.exitCode = 0;
    process.emit('exit', 0, null);
  }, 10));
  await stopChildProcess(child, { graceMs: 100, forceWaitMs: 100 });
  assert.deepEqual(child.signals, ['default']);
  assert.equal(child.exitCode, 0);
});

test('gateway shutdown force-stops a child that ignores the initial stop', async () => {
  const child = new FakeChild((process, signal) => {
    if (signal !== 'SIGKILL') return;
    process.exitCode = 1;
    process.emit('exit', 1, null);
  });
  await stopChildProcess(child, { graceMs: 10, forceWaitMs: 100 });
  assert.deepEqual(child.signals, ['default', 'SIGKILL']);
  assert.equal(child.exitCode, 1);
});

test('gateway shutdown does nothing for an already exited child', async () => {
  const child = new FakeChild();
  child.exitCode = 0;
  await stopChildProcess(child, { graceMs: 10 });
  assert.deepEqual(child.signals, []);
});
