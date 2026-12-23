import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDailyVoteToggle,
  compareCoinVotes,
  getCoinVoteScore,
  getCryptoVoteDayKey,
  getTodayVoteCounts,
  getVotedCoinsList,
  persistCoinVote,
} from './coinVotes.js';

test('getCryptoVoteDayKey rolls over at 07:00 UTC+7 (00:00 UTC)', () => {
  const before7am = Date.parse('2026-12-23T06:59:59+07:00');
  const at7am = Date.parse('2026-12-23T07:00:00+07:00');
  assert.equal(getCryptoVoteDayKey(before7am), '2026-12-22');
  assert.equal(getCryptoVoteDayKey(at7am), '2026-12-23');
});

test('getTodayVoteCounts keeps multi-click counts during same day and resets at 07:00 VN next day while preserving total', () => {
  const vote = {
    likes: 7,
    dislikes: 2,
    today_likes: 3,
    today_dislikes: 1,
    last_vote_date: '2026-12-23',
    last_vote_type: 'like',
  };
  const sameDayMorning = Date.parse('2026-12-23T08:00:00+07:00');
  const sameDayBeforeReset = Date.parse('2026-12-24T06:59:59+07:00');
  const nextDayAtReset = Date.parse('2026-12-24T07:00:00+07:00');

  assert.deepEqual(getTodayVoteCounts(vote, sameDayMorning), {
    likes: 3,
    dislikes: 1,
    score: 2,
    lastVoteType: 'like',
  });
  assert.deepEqual(getTodayVoteCounts(vote, sameDayBeforeReset), {
    likes: 3,
    dislikes: 1,
    score: 2,
    lastVoteType: 'like',
  });
  assert.deepEqual(getTodayVoteCounts(vote, nextDayAtReset), {
    likes: 0,
    dislikes: 0,
    score: 0,
    lastVoteType: null,
  });
  // Total Conviction score stays intact across days
  assert.equal(getCoinVoteScore(vote), 5);
});

test('applyDailyVoteToggle handles vote, 2nd-click undo, switch, and next-day 07:00 VN rollover', () => {
  const day1 = Date.parse('2026-12-23T10:00:00+07:00');
  const day2 = Date.parse('2026-12-24T07:00:00+07:00');
  const toRow = (res) => ({
    likes: res.likes,
    dislikes: res.dislikes,
    today_likes: res.todayLikes,
    today_dislikes: res.todayDislikes,
    last_vote_date: res.lastVoteDate,
    last_vote_type: res.lastVoteType,
  });

  // 1) null -> like
  const liked = applyDailyVoteToggle(null, 'like', day1);
  assert.deepEqual(liked, {
    likes: 1, dislikes: 0, todayLikes: 1, todayDislikes: 0, lastVoteDate: '2026-12-23', lastVoteType: 'like',
  });

  // 2) like -> like (undo)
  const undoneLike = applyDailyVoteToggle(toRow(liked), 'like', day1);
  assert.deepEqual(undoneLike, {
    likes: 0, dislikes: 0, todayLikes: 0, todayDislikes: 0, lastVoteDate: null, lastVoteType: null,
  });

  // 3) like -> dislike (switch today)
  const switchedToDislike = applyDailyVoteToggle(toRow(liked), 'dislike', day1);
  assert.deepEqual(switchedToDislike, {
    likes: 0, dislikes: 1, todayLikes: 0, todayDislikes: 1, lastVoteDate: '2026-12-23', lastVoteType: 'dislike',
  });

  // 4) dislike -> dislike (undo)
  const undoneDislike = applyDailyVoteToggle(toRow(switchedToDislike), 'dislike', day1);
  assert.deepEqual(undoneDislike, {
    likes: 0, dislikes: 0, todayLikes: 0, todayDislikes: 0, lastVoteDate: null, lastVoteType: null,
  });

  // 5) dislike -> like (switch today)
  const switchedToLike = applyDailyVoteToggle(toRow(switchedToDislike), 'like', day1);
  assert.deepEqual(switchedToLike, {
    likes: 1, dislikes: 0, todayLikes: 1, todayDislikes: 0, lastVoteDate: '2026-12-23', lastVoteType: 'like',
  });

  // 6) next day at 07:00 VN: new like adds on top of cumulative total while today resets to 1/0
  const nextDayLike = applyDailyVoteToggle(toRow(switchedToLike), 'like', day2);
  assert.deepEqual(nextDayLike, {
    likes: 2, dislikes: 0, todayLikes: 1, todayDislikes: 0, lastVoteDate: '2026-12-24', lastVoteType: 'like',
  });
});

test('getCoinVoteScore computes net likes minus dislikes', () => {
  assert.equal(getCoinVoteScore({ likes: 5, dislikes: 2 }), 3);
  assert.equal(getCoinVoteScore({ likes: 1, dislikes: 4 }), -3);
  assert.equal(getCoinVoteScore(null), 0);
});

test('compareCoinVotes orders by net score, then likes, then updated_at, then symbol', () => {
  const a = { symbol: 'SOL', likes: 5, dislikes: 1, updated_at: '2026-12-23T01:00:00Z' }; // +4
  const b = { symbol: 'BTC', likes: 4, dislikes: 0, updated_at: '2026-12-23T02:00:00Z' }; // +4 (fewer likes)
  const c = { symbol: 'ETH', likes: 2, dislikes: 0, updated_at: '2026-12-23T03:00:00Z' }; // +2
  const d = { symbol: 'DOGE', likes: 0, dislikes: 3, updated_at: '2026-12-23T04:00:00Z' }; // -3
  const e = { symbol: 'ARB', likes: 4, dislikes: 0, updated_at: '2026-12-23T05:00:00Z' }; // +4 (newer than BTC)

  const sorted = [d, c, b, e, a].sort(compareCoinVotes);
  assert.deepEqual(
    sorted.map((item) => item.symbol),
    ['SOL', 'ARB', 'BTC', 'ETH', 'DOGE'],
  );
});

test('getVotedCoinsList includes only coins with net score >= +1', () => {
  const list = getVotedCoinsList({
    'binance-spot:SOLUSDT': { symbol: 'SOL', likes: 3, dislikes: 1, updated_at: '2026-12-23T01:00:00Z' },
    'binance-spot:BTCUSDT': { symbol: 'BTC', likes: 1, dislikes: 0, updated_at: '2026-12-23T01:30:00Z' },
    'binance-spot:ETHUSDT': { symbol: 'ETH', likes: 1, dislikes: 1, updated_at: '2026-12-23T02:00:00Z' },
    'binance-spot:XRPUSDT': { symbol: 'XRP', likes: 0, dislikes: 0, updated_at: '2026-12-23T02:30:00Z' },
    'binance-spot:ADAUSDT': { symbol: 'ADA', likes: 0, dislikes: 2, updated_at: '2026-12-23T03:00:00Z' },
  });
  assert.deepEqual(list.map((item) => item.symbol), ['SOL', 'BTC']);
});

test('persistCoinVote upserts cumulative and daily counts and deletes when total is 0/0', async () => {
  const calls = [];
  const mockSupabase = {
    from(table) {
      return {
        async upsert(row, options) {
          calls.push({ op: 'upsert', table, row, options });
          return { error: null };
        },
        delete() {
          return {
            async eq(col, val) {
              calls.push({ op: 'delete', table, col, val });
              return { error: null };
            },
          };
        },
      };
    },
  };

  const coin = {
    provider: 'binance-spot',
    instrument: 'SOLUSDT',
    symbol: 'SOL',
    name: 'Solana',
    exchange: 'Binance Spot',
  };

  const saved = await persistCoinVote(mockSupabase, coin, {
    likes: 7,
    dislikes: 2,
    todayLikes: 3,
    todayDislikes: 1,
    lastVoteDate: '2026-12-23',
    lastVoteType: 'like',
  });
  assert.equal(saved.error, null);
  assert.equal(saved.row.likes, 7);
  assert.equal(saved.row.dislikes, 2);
  assert.equal(saved.row.today_likes, 3);
  assert.equal(saved.row.today_dislikes, 1);
  assert.equal(saved.row.last_vote_date, '2026-12-23');
  assert.equal(saved.row.last_vote_type, 'like');
  assert.equal(calls[0].op, 'upsert');

  const cleared = await persistCoinVote(mockSupabase, coin, { likes: 0, dislikes: 0 });
  assert.equal(cleared.error, null);
  assert.equal(cleared.row, null);
  assert.equal(calls[1].op, 'delete');
  assert.equal(calls[1].val, 'binance-spot:SOLUSDT');
});
