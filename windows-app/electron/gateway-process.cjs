'use strict';

function stopChildProcess(child, { graceMs = 3000, forceWaitMs = 1500 } = {}) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let finished = false;
    let forceTimer;
    let finalTimer;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(forceTimer);
      clearTimeout(finalTimer);
      child.removeListener('exit', finish);
      resolve();
    };
    child.once('exit', finish);
    try { child.kill(); } catch { /* Retry with force-stop after the grace period. */ }
    forceTimer = setTimeout(() => {
      if (child.exitCode === null) {
        try { child.kill('SIGKILL'); } catch {}
      }
      if (child.exitCode !== null) finish();
      else finalTimer = setTimeout(finish, forceWaitMs);
    }, graceMs);
    if (child.exitCode !== null) finish();
  });
}

function drainChildOutput(child) {
  const discard = () => {};
  child.stdout?.on('data', discard);
  child.stderr?.on('data', discard);
}

module.exports = { drainChildOutput, stopChildProcess };
