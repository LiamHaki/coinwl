const GOLDRUSH_API = 'https://api.covalenthq.com/v1';

const CHAIN_MAP = {
  ethereum: 'eth-mainnet',
  arbitrum: 'arbitrum-mainnet',
  base: 'base-mainnet',
  optimism: 'optimism-mainnet',
  polygon: 'matic-mainnet',
  bsc: 'bsc-mainnet',
  solana: 'solana-mainnet',
  avalanche: 'avax-mainnet',
  mantle: 'mantle-mainnet',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const SOL_ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Serverless proxy for GoldRush (Covalent) token_holders_v2.
 * Keeps GOLDRUSH_API_KEY strictly on the server with zero database storage.
 *
 * GET /api/holders?chain=ethereum&address=0x...&date=2026-12-20&pageSize=30
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GOLDRUSH_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'GOLDRUSH_API_KEY is not configured on the server.',
      code: 'MISSING_KEY',
    });
  }

  const query = req.query || Object.fromEntries(new URL(req.url || '/', 'http://localhost').searchParams);
  const chainKey = String(query?.chain || '').trim().toLowerCase();
  const chainName = CHAIN_MAP[chainKey];
  if (!chainName) {
    return res.status(400).json({ error: 'Unsupported chain parameter.' });
  }

  const address = String(query?.address || '').trim();
  const isValidAddr = chainKey === 'solana' ? SOL_ADDR_RE.test(address) : EVM_ADDR_RE.test(address);
  if (!isValidAddr) {
    return res.status(400).json({ error: 'Invalid token contract address.' });
  }

  const date = String(query?.date || '').trim();
  if (date && !DATE_RE.test(date)) {
    return res.status(400).json({ error: 'Date must use YYYY-MM-DD format.' });
  }

  const rawPageSize = Number(query?.pageSize);
  const limit = Number.isFinite(rawPageSize)
    ? Math.min(100, Math.max(10, Math.floor(rawPageSize)))
    : 30;

  // GoldRush token_holders_v2 ONLY accepts page-size=100 or page-size=1000 (other values return HTTP 400).
  const params = new URLSearchParams({ 'page-size': '100' });
  if (date) params.set('date', date);

  const url = `${GOLDRUSH_API}/${encodeURIComponent(chainName)}/tokens/${encodeURIComponent(address)}/token_holders_v2/?${params}`;

  try {
    const upstream = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    });

    if (!upstream.ok) {
      let detail = '';
      try {
        const errJson = await upstream.json();
        detail = typeof errJson?.error_message === 'string' ? errJson.error_message.slice(0, 180) : '';
      } catch {
        // Ignore non-JSON error bodies
      }
      return res.status(upstream.status).json({
        error: detail
          ? `GoldRush API HTTP ${upstream.status}: ${detail}`
          : `GoldRush API returned HTTP ${upstream.status}`,
      });
    }

    const payload = await upstream.json();
    if (payload?.error) {
      return res.status(502).json({
        error: typeof payload.error_message === 'string'
          ? `GoldRush error: ${payload.error_message.slice(0, 180)}`
          : 'GoldRush returned an error.',
      });
    }

    const rawItems = Array.isArray(payload?.data?.items) ? payload.data.items : [];
    const items = rawItems.slice(0, limit);
    const decimals = Number(items[0]?.contract_decimals);
    const scale = Number.isFinite(decimals) && decimals >= 0 && decimals <= 36 ? 10 ** decimals : 1;
    const rawSupply = Number(items[0]?.total_supply);
    const totalSupply = Number.isFinite(rawSupply) && rawSupply > 0 ? rawSupply / scale : null;

    const holders = items
      .map((item) => {
        const bal = Number(item?.balance) / scale;
        if (!item?.address || !Number.isFinite(bal)) return null;
        return {
          address: String(item.address),
          balance: bal,
          share: totalSupply && totalSupply > 0 ? (bal / totalSupply) * 100 : null,
          label: '',
        };
      })
      .filter(Boolean);

    // Past dates are immutable blockchain state -> cache aggressively on CDN.
    const today = new Date().toISOString().slice(0, 10);
    const cacheSeconds = date && date < today ? 86400 : 900;
    res.setHeader('Cache-Control', `public, s-maxage=${cacheSeconds}, stale-while-revalidate=3600`);

    return res.status(200).json({
      source: 'goldrush',
      snapshotDate: date || today,
      capturedAt: new Date().toISOString(),
      chain: chainKey,
      contractAddress: address,
      totalSupply,
      holders,
    });
  } catch (err) {
    console.error('GoldRush proxy error:', err);
    return res.status(502).json({ error: 'Unable to reach GoldRush API.' });
  }
}
