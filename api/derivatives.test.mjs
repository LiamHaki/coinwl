import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketOrderbookDepth, normalizeDerivativesSymbol } from './derivatives.js';

test('normalizeDerivativesSymbol cleans exchange quote suffixes and k/1000 prefixes', () => {
  assert.equal(normalizeDerivativesSymbol('BTCUSDT'), 'BTC');
  assert.equal(normalizeDerivativesSymbol('sol-usd'), 'SOL');
  assert.equal(normalizeDerivativesSymbol('kPEPE'), 'PEPE');
  assert.equal(normalizeDerivativesSymbol('1000SHIBUSDT'), 'SHIB');
  assert.equal(normalizeDerivativesSymbol(''), '');
});

test('bucketOrderbookDepth computes ±5% / ±10% ratios and identifies top Bid/Ask walls', () => {
  assert.equal(bucketOrderbookDepth([], [], 0), null);

  const mid = 100;
  const bids = [
    ['98', '100'], // $9,800 within ±5%
    ['96', '300'], // $28,800 within ±5% (top bid wall)
    ['92', '50'],  // $4,600 within ±10% only
    ['80', '999'], // outside ±10%, ignored
  ];
  const asks = [
    ['102', '100'], // $10,200 within ±5%
    ['104', '200'], // $20,800 within ±5% (top ask wall)
    ['108', '50'],  // $5,400 within ±10% only
    ['125', '999'], // outside ±10%, ignored
  ];

  const ob = bucketOrderbookDepth(bids, asks, mid, { rangePct: 0.10, bucketsPerSide: 20 });
  assert.ok(ob);
  assert.equal(ob.bidUsd5Pct, 9800 + 28800);
  assert.equal(ob.askUsd5Pct, 10200 + 20800);
  assert.equal(ob.bidUsd10Pct, 9800 + 28800 + 4600);
  assert.equal(ob.askUsd10Pct, 10200 + 20800 + 5400);
  assert.ok(ob.bidRatio5Pct > 0.5);
  assert.ok(ob.topBidWall && Math.abs(ob.topBidWall.usd - 28800) < 1);
  assert.ok(ob.topAskWall && Math.abs(ob.topAskWall.usd - 20800) < 1);
  assert.ok(ob.buckets.length > 0);
});
