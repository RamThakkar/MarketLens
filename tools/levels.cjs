'use strict';

const { calculateLevels } = require('../frontend/levels.js');

function run(args) {
  if (args.length !== 6 || args.some(v => v.trim() === '')) {
    throw new Error('Usage: node tools/levels.cjs DAY_HIGH DAY_LOW DAY_CLOSE WEEK_HIGH WEEK_LOW WEEK_CLOSE');
  }
  const period = ([high, low, close]) => ({ high, low, close });
  const numbers = args.map(Number);
  const levels = calculateLevels(period(numbers), period(numbers.slice(3)));
  const fmt = n => n.toFixed(2);
  const rows = Object.entries(levels).map(([key, value]) =>
    key === 'CPR' ? [key, value.pivot, value.low, value.high] : [key, value, value, value]
  );
  console.log('reference,level,lower,upper');
  for (const [name, ...values] of rows.sort((a, b) => b[1] - a[1])) {
    console.log([name, ...values.map(fmt)].join(','));
  }
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
