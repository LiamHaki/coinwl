import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLinksFromWebsiteHtml,
  normalizeCoinGeckoPlatforms,
  pickBestDefiLlamaProtocol,
  stripShortDescription,
} from './backfill-coin-sources.mjs';

test('extractLinksFromWebsiteHtml prioritizes twitter:site meta over body links', () => {
  const html = `
    <html>
      <head>
        <meta name="twitter:site" content="@HyperliquidX" />
        <meta content="summary_large_image" name="twitter:card" />
      </head>
      <body>
        <p>Backed by <a href="https://x.com/paradigm">Paradigm</a></p>
      </body>
    </html>
  `;
  const res = extractLinksFromWebsiteHtml(html, 'https://hyperfoundation.org', {
    symbol: 'HYPE',
    name: 'Hyperliquid',
  });
  assert.equal(res.xHandle, 'HyperliquidX');
});

test('extractLinksFromWebsiteHtml extracts footer X handle and ignores platform/audit/intent/status links', () => {
  const html = `
    <html>
      <body>
        <main>
          <a href="https://x.com/intent/tweet?text=hello">Share</a>
          <a href="https://x.com/someuser/status/1234567890">Post</a>
          <a href="https://x.com/certik">Audit by CertiK</a>
          <a href="https://x.com/vercel">Built with Vercel</a>
        </main>
        <footer>
          <a href="https://twitter.com/opentensor?lang=en">Follow us</a>
        </footer>
      </body>
    </html>
  `;
  const res = extractLinksFromWebsiteHtml(html, 'https://bittensor.com', {
    symbol: 'TAO',
    name: 'Bittensor',
  });
  assert.equal(res.xHandle, 'opentensor');
});

test('extractLinksFromWebsiteHtml prefers handle matching project name/symbol among multiple footer links', () => {
  const html = `
    <html>
      <body>
        <footer>
          <a href="https://x.com/partner_labs">Partner</a>
          <a href="https://x.com/Uniswap">Uniswap Official</a>
        </footer>
      </body>
    </html>
  `;
  const res = extractLinksFromWebsiteHtml(html, 'https://uniswap.org', {
    symbol: 'UNI',
    name: 'Uniswap',
  });
  assert.equal(res.xHandle, 'Uniswap');
});

test('extractLinksFromWebsiteHtml extracts RSS, Medium/Substack blogs, GitHub, and Docs links', () => {
  const html = `
    <html>
      <head>
        <link rel="alternate" type="application/rss+xml" title="Blog RSS" href="/blog/rss.xml" />
      </head>
      <body>
        <footer>
          <a href="https://x.com/arbitrum">X</a>
          <a href="https://medium.com/@arbitrum/some-article">Medium</a>
          <a href="https://github.com/OffchainLabs/nitro">GitHub</a>
          <a href="https://docs.arbitrum.io/welcome">Docs</a>
        </footer>
      </body>
    </html>
  `;
  const res = extractLinksFromWebsiteHtml(html, 'https://arbitrum.io', {
    symbol: 'ARB',
    name: 'Arbitrum',
  });
  assert.equal(res.xHandle, 'arbitrum');
  assert.deepEqual(res.blogUrls, [
    'https://arbitrum.io/blog/rss.xml',
    'https://medium.com/@arbitrum',
  ]);
  assert.equal(res.githubUrl, 'https://github.com/OffchainLabs/nitro');
  assert.equal(res.docsUrl, 'https://docs.arbitrum.io/');
});

test('pickBestDefiLlamaProtocol avoids micro-TVL symbol collisions like Solana Farm vs Solana', () => {
  const picked = pickBestDefiLlamaProtocol([
    { name: 'Solana Farm', slug: 'solana-farm', symbol: 'SOL', tvl: 167.39, url: '', twitter: 'solana_farm' },
    { name: 'Solana', slug: 'solana', symbol: 'SOL', tvl: null, url: 'https://solana.com/', twitter: 'solana' },
  ], { symbol: 'SOL', name: 'Solana' });
  assert.equal(picked?.twitterHandle, 'solana');
  assert.equal(picked?.url, 'https://solana.com/');

  const rejected = pickBestDefiLlamaProtocol([
    { name: 'Tiny Fake Coin', slug: 'tiny-fake', symbol: 'XYZ', tvl: 500, url: 'https://fake.io', twitter: 'fake_xyz' },
  ], { symbol: 'XYZ', name: 'Real XYZ Protocol' });
  assert.equal(rejected, null);
});

test('normalizeCoinGeckoPlatforms maps supported chains and skips empty addresses', () => {
  const contracts = normalizeCoinGeckoPlatforms({
    ethereum: '0x1234',
    'arbitrum-one': '0xabcd',
    solana: 'So11111',
    unknown_chain: '0x9999',
    base: '',
  });
  assert.deepEqual(
    contracts.map((c) => `${c.chain}:${c.address}`),
    ['ethereum:0x1234', 'arbitrum:0xabcd', 'solana:So11111'],
  );
});

test('stripShortDescription strips HTML tags and truncates cleanly', () => {
  assert.equal(
    stripShortDescription('<p>Ethereum is a <b>decentralized</b> &amp; open platform.</p>'),
    'Ethereum is a decentralized & open platform.',
  );
  const longText = 'Word '.repeat(80);
  const shortened = stripShortDescription(longText, 100);
  assert.ok(shortened.length <= 100);
  assert.ok(shortened.endsWith('...'));
});
