'use strict';

function retryDelayMs(attempt) {
  if (!Number.isInteger(attempt) || attempt < 0) throw new TypeError('attempt must be a non-negative integer');
  return Math.min(60_000, 2_000 * (2 ** Math.min(attempt, 8)));
}

module.exports = { retryDelayMs };
