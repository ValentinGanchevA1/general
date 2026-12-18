'use strict';

// Only numeric diagnostic values leave the process. Do not coerce objects or strings.
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 'unavailable';
}

function safeStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : 'unavailable';
}

module.exports = { safeCount, safeStatus };
