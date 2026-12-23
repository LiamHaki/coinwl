import React, { useEffect, useRef } from 'react';

const TV_SCRIPT_URL = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';

function mapTimeframeToTvInterval(timeframe) {
  switch (String(timeframe || '').toLowerCase()) {
    case '15m':
    case '24h':
      return '15';
    case '1h':
    case '3d':
    case '7d':
      return '60';
    case '4h':
    case '30d':
      return '240';
    case '1w':
      return 'W';
    case '1m':
    case '1M':
      return 'M';
    case '1d':
    case '90d':
    case '1y':
    case 'all':
    default:
      return 'D';
  }
}

export function resolveTradingViewSymbol(coin) {
  const provider = String(coin?.provider || '').toLowerCase();
  const instrument = String(coin?.instrument || '').trim();
  const symbol = String(coin?.symbol || '').trim();

  if (provider === 'binance-spot') {
    return `BINANCE:${instrument.toUpperCase()}`;
  }
  if (provider === 'binance-futures') {
    return `BINANCE:${instrument.toUpperCase()}.P`;
  }
  if (provider === 'okx') {
    return `OKX:${instrument.replace(/-/g, '').toUpperCase()}`;
  }
  if (provider === 'coinbase') {
    return `COINBASE:${instrument.replace(/-/g, '').toUpperCase()}`;
  }

  let cleanSymbol = symbol.replace(/-USD$/i, '');
  if (/^k[A-Z]{2,}$/.test(cleanSymbol)) cleanSymbol = cleanSymbol.slice(1);
  if (/^1000[A-Z0-9]+$/.test(cleanSymbol.toUpperCase()) && cleanSymbol.length > 4) {
    cleanSymbol = cleanSymbol.slice(4);
  }
  return `${cleanSymbol.toUpperCase()}USDT`;
}

export default function TradingViewWidget({ coin, theme, timeframe }) {
  const containerRef = useRef(null);
  const tvSymbol = resolveTradingViewSymbol(coin);
  const tvInterval = mapTimeframeToTvInterval(timeframe);
  const isDark = theme === 'dark';

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    container.innerHTML = '';

    const widgetDiv = document.createElement('div');
    widgetDiv.className = 'tradingview-widget-container__widget';
    widgetDiv.style.height = '100%';
    widgetDiv.style.width = '100%';
    container.appendChild(widgetDiv);

    const script = document.createElement('script');
    script.src = TV_SCRIPT_URL;
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: tvSymbol,
      interval: tvInterval,
      timezone: 'Asia/Ho_Chi_Minh',
      theme: isDark ? 'dark' : 'light',
      style: '1',
      locale: 'en',
      backgroundColor: isDark ? '#1E1F20' : '#F7F8FA',
      gridColor: isDark ? 'rgba(51, 53, 55, 0.7)' : 'rgba(203, 213, 225, 0.45)',
      allow_symbol_change: true,
      hide_side_toolbar: false,
      save_image: true,
      details: false,
      calendar: false,
      support_host: 'https://www.tradingview.com',
    });
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [tvSymbol, tvInterval, isDark]);

  return (
    <div className="tv-widget-stage">
      <div
        ref={containerRef}
        className="tradingview-widget-container"
        style={{ height: '100%', width: '100%' }}
      />
    </div>
  );
}

