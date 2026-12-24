// Crypto day rolls over at 00:00 UTC === 07:00 UTC+7 (Vietnam time)
export function getCryptoVoteDayKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function getTodayVoteCounts(vote, nowMs = Date.now()) {
  if (!vote || vote.last_vote_date !== getCryptoVoteDayKey(nowMs)) {
    return { likes: 0, dislikes: 0, score: 0, lastVoteType: null };
  }
  const likes = Math.max(0, Number(vote.today_likes) || 0);
  const dislikes = Math.max(0, Number(vote.today_dislikes) || 0);
  const lastVoteType = vote.last_vote_type === 'like' || vote.last_vote_type === 'dislike'
    ? vote.last_vote_type
    : null;
  return { likes, dislikes, score: likes - dislikes, lastVoteType };
}

export function getCoinVoteScore(vote) {
  const likes = Number(vote?.likes) || 0;
  const dislikes = Number(vote?.dislikes) || 0;
  return likes - dislikes;
}

export function computeSinceAddedPercent(currentPrice, firstLikedPrice) {
  const cur = Number(currentPrice);
  const entry = Number(firstLikedPrice);
  if (!Number.isFinite(cur) || !Number.isFinite(entry) || cur <= 0 || entry <= 0) {
    return null;
  }
  return ((cur - entry) / entry) * 100;
}

export function applyDailyVoteToggle(current, action, nowMs = Date.now()) {
  if (action !== 'like' && action !== 'dislike') return null;

  const currentLikes = Math.max(0, Number(current?.likes) || 0);
  const currentDislikes = Math.max(0, Number(current?.dislikes) || 0);
  const todayKey = getCryptoVoteDayKey(nowMs);
  const todayVote = current?.last_vote_date === todayKey
    && (current?.last_vote_type === 'like' || current?.last_vote_type === 'dislike')
    ? current.last_vote_type
    : null;

  if (action === 'like') {
    if (todayVote === 'like') {
      return {
        likes: Math.max(0, currentLikes - 1),
        dislikes: currentDislikes,
        todayLikes: 0,
        todayDislikes: 0,
        lastVoteDate: null,
        lastVoteType: null,
      };
    }
    if (todayVote === 'dislike') {
      return {
        likes: currentLikes + 1,
        dislikes: Math.max(0, currentDislikes - 1),
        todayLikes: 1,
        todayDislikes: 0,
        lastVoteDate: todayKey,
        lastVoteType: 'like',
      };
    }
    return {
      likes: currentLikes + 1,
      dislikes: currentDislikes,
      todayLikes: 1,
      todayDislikes: 0,
      lastVoteDate: todayKey,
      lastVoteType: 'like',
    };
  }

  // action === 'dislike'
  if (todayVote === 'dislike') {
    return {
      likes: currentLikes,
      dislikes: Math.max(0, currentDislikes - 1),
      todayLikes: 0,
      todayDislikes: 0,
      lastVoteDate: null,
      lastVoteType: null,
    };
  }
  if (todayVote === 'like') {
    return {
      likes: Math.max(0, currentLikes - 1),
      dislikes: currentDislikes + 1,
      todayLikes: 0,
      todayDislikes: 1,
      lastVoteDate: todayKey,
      lastVoteType: 'dislike',
    };
  }
  return {
    likes: currentLikes,
    dislikes: currentDislikes + 1,
    todayLikes: 0,
    todayDislikes: 1,
    lastVoteDate: todayKey,
    lastVoteType: 'dislike',
  };
}

export function compareCoinVotes(left, right) {
  const scoreDiff = getCoinVoteScore(right) - getCoinVoteScore(left);
  if (scoreDiff !== 0) return scoreDiff;

  const likesDiff = (Number(right?.likes) || 0) - (Number(left?.likes) || 0);
  if (likesDiff !== 0) return likesDiff;

  const leftTs = Date.parse(left?.updated_at || '') || 0;
  const rightTs = Date.parse(right?.updated_at || '') || 0;
  if (rightTs !== leftTs) return rightTs - leftTs;

  return String(left?.symbol || '').localeCompare(String(right?.symbol || ''));
}

export function getVotedCoinsList(votesByKey) {
  if (!votesByKey || typeof votesByKey !== 'object') return [];
  return Object.values(votesByKey)
    .filter((item) => item && getCoinVoteScore(item) >= 1)
    .sort(compareCoinVotes);
}

const FULL_VOTE_COLUMNS = 'market_key, symbol, name, provider, instrument, exchange, likes, dislikes, today_likes, today_dislikes, last_vote_date, last_vote_type, first_liked_price, updated_at';
const BASE_VOTE_COLUMNS = 'market_key, symbol, name, provider, instrument, exchange, likes, dislikes, today_likes, today_dislikes, last_vote_date, last_vote_type, updated_at';

function isMissingColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || '');
  return code === '42703'
    || code === 'PGRST204'
    || /column .* does not exist|could not find .* column/i.test(message);
}

export async function fetchAllCoinVotes(supabaseClient) {
  if (!supabaseClient) return { votesByKey: {}, error: null };

  let { data, error } = await supabaseClient
    .from('coin_votes')
    .select(FULL_VOTE_COLUMNS);

  if (error && isMissingColumnError(error)) {
    ({ data, error } = await supabaseClient
      .from('coin_votes')
      .select(BASE_VOTE_COLUMNS));
  }

  if (error) {
    return { votesByKey: {}, error };
  }

  const votesByKey = {};
  for (const row of data || []) {
    if (!row?.market_key) continue;
    const entryPrice = Number(row.first_liked_price);
    votesByKey[row.market_key] = {
      market_key: row.market_key,
      symbol: row.symbol,
      name: row.name,
      provider: row.provider,
      instrument: row.instrument,
      exchange: row.exchange,
      likes: Number(row.likes) || 0,
      dislikes: Number(row.dislikes) || 0,
      today_likes: Number(row.today_likes) || 0,
      today_dislikes: Number(row.today_dislikes) || 0,
      last_vote_date: row.last_vote_date || null,
      last_vote_type: row.last_vote_type || null,
      first_liked_price: Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null,
      updated_at: row.updated_at,
    };
  }
  return { votesByKey, error: null };
}

export async function persistCoinVote(
  supabaseClient,
  coin,
  {
    likes,
    dislikes,
    todayLikes = 0,
    todayDislikes = 0,
    lastVoteDate = null,
    lastVoteType = null,
    firstLikedPrice = null,
  },
) {
  if (!supabaseClient || !coin?.provider || !coin?.instrument) {
    return { row: null, error: new Error('Missing Supabase client or coin identifier.') };
  }

  const safeLikes = Math.max(0, Math.floor(Number(likes) || 0));
  const safeDislikes = Math.max(0, Math.floor(Number(dislikes) || 0));
  const safeTodayLikes = Math.max(0, Math.floor(Number(todayLikes) || 0));
  const safeTodayDislikes = Math.max(0, Math.floor(Number(todayDislikes) || 0));
  const entryPriceNum = Number(firstLikedPrice);
  const safeEntryPrice = Number.isFinite(entryPriceNum) && entryPriceNum > 0 ? entryPriceNum : null;
  const marketKey = `${coin.provider}:${coin.instrument}`;

  if (safeLikes === 0 && safeDislikes === 0) {
    const { error } = await supabaseClient
      .from('coin_votes')
      .delete()
      .eq('market_key', marketKey);
    return { row: null, error: error || null };
  }

  const baseRow = {
    market_key: marketKey,
    symbol: coin.symbol,
    name: coin.name || coin.symbol,
    provider: coin.provider,
    instrument: coin.instrument,
    exchange: coin.exchange || coin.provider,
    likes: safeLikes,
    dislikes: safeDislikes,
    today_likes: safeTodayLikes,
    today_dislikes: safeTodayDislikes,
    last_vote_date: lastVoteDate || null,
    last_vote_type: lastVoteType || null,
    updated_at: new Date().toISOString(),
  };

  const row = {
    ...baseRow,
    first_liked_price: safeEntryPrice,
  };

  let { error } = await supabaseClient
    .from('coin_votes')
    .upsert(row, { onConflict: 'market_key' });

  if (error && isMissingColumnError(error)) {
    ({ error } = await supabaseClient
      .from('coin_votes')
      .upsert(baseRow, { onConflict: 'market_key' }));
    return {
      row: error ? null : { ...baseRow, first_liked_price: null },
      error: error || null,
    };
  }

  return { row: error ? null : row, error: error || null };
}
