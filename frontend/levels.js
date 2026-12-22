'use strict';

// High, low and close must refer to a completed period for the same instrument.
function checkPeriod(period, label) {
  const { high, low, close } = period || {};
  if (![high, low, close].every(Number.isFinite) || low > high ||
      close < low || close > high) {
    throw new RangeError(label + ' needs finite values with low <= close <= high.');
  }
}

function calculateLevels(previousDay, previousWeek) {
  checkPeriod(previousDay, 'Previous day');
  checkPeriod(previousWeek, 'Previous week');
  const { high, low, close } = previousDay;
  const pivot = (high + low + close) / 3;
  const midpoint = (high + low) / 2;
  const reflected = 2 * pivot - midpoint;

  return {
    PDH: high,
    PDL: low,
    PDC: close,
    R1: 2 * pivot - low,
    S1: 2 * pivot - high,
    WP: (previousWeek.high + previousWeek.low + previousWeek.close) / 3,
    CPR: { low: Math.min(midpoint, reflected), pivot, high: Math.max(midpoint, reflected) },
  };
}

// A new visit requires a new session or two complete, non-overlapping candles.
function findVisits(bars, band) {
  let lastDate;
  let away = 2;
  const visits = [];
  let prevClose;
  for (const bar of bars) {
    if (lastDate !== bar.date) { away = 2; prevClose = bar.ohlc[0]; }   // a session starts from its open
    const [, high, low] = bar.ohlc;
    if (low <= band.high && high >= band.low) {
      // The side price came from: above the level (it fell to it) or below it (it rose to it).
      const approach = prevClose > band.high ? 'above' : prevClose < band.low ? 'below' : (prevClose >= (band.high + band.low) / 2 ? 'above' : 'below');
      if (away >= 2) visits.push({ ...bar, approach });
      away = 0;
    } else {
      away++;
    }
    lastDate = bar.date;
    prevClose = bar.ohlc[3];
  }
  return visits;
}

if (typeof module !== 'undefined') {
  module.exports = { calculateLevels, findVisits };
}
