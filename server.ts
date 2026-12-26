import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  analyzeComexDayCylinder,
  computeNextDayDirection,
} from './src/math/cylinderFigureCatalog.ts';
import { analyzeComexDayShadows } from './src/math/cylinderShadowCatalog.ts';
import type {
  ComexCandle,
  ComexCylinderCatalogResponse,
  ComexDayResponse,
  ComexQuote,
  ComexShadowCatalogResponse,
  ComexStreamPayload,
  ComexYtdResponse,
  CylinderFigureCatalogRow,
  CylinderShadowCatalogRow,
} from './src/types/comexGold.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const SYMBOL = 'GC=F';
const NY_TIMEZONE = 'America/New_York';

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        shortName?: string;
        fullExchangeName?: string;
        exchangeName?: string;
        currency?: string;
        exchangeTimezoneName?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: { code?: string; description?: string } | null;
  };
}

const nyDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: NY_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const nyTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: NY_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatNyDate(unixSec: number): string {
  return nyDateFormatter.format(new Date(unixSec * 1000));
}

function formatNyTime(unixSec: number): string {
  return nyTimeFormatter.format(new Date(unixSec * 1000));
}

async function fetchYahooChart(interval: string, range: string): Promise<YahooChartResponse> {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastError: Error | null = null;

  for (const host of hosts) {
    const cacheBuster = Date.now();
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(SYMBOL)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=true&_=${cacheBuster}`;
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: '*/*',
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) {
        lastError = new Error(`Yahoo HTTP ${res.status} from ${host}`);
        continue;
      }
      const json = (await res.json()) as YahooChartResponse;
      if (json.chart?.error) {
        lastError = new Error(json.chart.error.description ?? 'Yahoo chart error');
        continue;
      }
      if (!json.chart?.result?.[0]) {
        lastError = new Error(`Empty result from ${host}`);
        continue;
      }
      return json;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error('Failed to fetch COMEX Gold data');
}

function extractRawBars(json: YahooChartResponse): {
  quote: ComexQuote;
  bars: ComexCandle[];
} {
  const result = json.chart!.result![0];
  const meta = result.meta ?? {};
  const timestamps = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0] ?? {};
  const opens = q.open ?? [];
  const highs = q.high ?? [];
  const lows = q.low ?? [];
  const closes = q.close ?? [];
  const volumes = q.volume ?? [];

  const bars: ComexCandle[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (
      typeof ts !== 'number' ||
      typeof o !== 'number' ||
      typeof h !== 'number' ||
      typeof l !== 'number' ||
      typeof c !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }
    const vRaw = volumes[i];
    const volume = typeof vRaw === 'number' && Number.isFinite(vRaw) ? Math.max(0, Math.round(vRaw)) : 0;

    bars.push({
      timestamp: ts,
      date: formatNyDate(ts),
      timeLabel: formatNyTime(ts),
      open: Number(o.toFixed(2)),
      high: Number(h.toFixed(2)),
      low: Number(l.toFixed(2)),
      close: Number(c.toFixed(2)),
      volume,
    });
  }

  const lastClose = bars.length > 0 ? bars[bars.length - 1].close : 0;
  const regularMarketPrice = Number((meta.regularMarketPrice ?? lastClose).toFixed(2));
  const prevClose = Number(
    (meta.previousClose ?? meta.chartPreviousClose ?? regularMarketPrice).toFixed(2),
  );
  const change = Number((regularMarketPrice - prevClose).toFixed(2));
  const changePercent = prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(3)) : 0;

  const quote: ComexQuote = {
    symbol: meta.symbol ?? SYMBOL,
    shortName: meta.shortName ?? 'COMEX Gold Futures',
    exchangeName: meta.fullExchangeName ?? meta.exchangeName ?? 'COMEX',
    currency: meta.currency ?? 'USD',
    timezone: meta.exchangeTimezoneName ?? NY_TIMEZONE,
    regularMarketPrice,
    previousClose: prevClose,
    change,
    changePercent,
    dayHigh: Number((meta.regularMarketDayHigh ?? regularMarketPrice).toFixed(2)),
    dayLow: Number((meta.regularMarketDayLow ?? regularMarketPrice).toFixed(2)),
    dayVolume: Math.round(meta.regularMarketVolume ?? 0),
    marketTime: meta.regularMarketTime ?? Math.floor(Date.now() / 1000),
    fetchedAt: Date.now(),
  };

  return { quote, bars };
}

/**
 * Aggregates raw 5-minute COMEX bars into exact 10-minute OHLCV candlesticks
 * aligned on 600-second (:00, :10, :20, :30, :40, :50) boundaries in America/New_York.
 */
function aggregateToTenMinuteCandles(fiveMinBars: ComexCandle[]): ComexCandle[] {
  const buckets = new Map<number, ComexCandle>();

  for (const bar of fiveMinBars) {
    const bucketTs = Math.floor(bar.timestamp / 600) * 600;
    const existing = buckets.get(bucketTs);
    if (!existing) {
      buckets.set(bucketTs, {
        timestamp: bucketTs,
        date: formatNyDate(bucketTs),
        timeLabel: formatNyTime(bucketTs),
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      if (bar.high > existing.high) existing.high = bar.high;
      if (bar.low < existing.low) existing.low = bar.low;
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

let ytdDailyCache: CacheEntry<{ quote: ComexQuote; bars: ComexCandle[] }> | null = null;
let ytdHourlyCache: CacheEntry<ComexCandle[]> | null = null;
let sixtyDayTenMinCache: CacheEntry<{ quote: ComexQuote; candles: ComexCandle[] }> | null = null;
let liveTodayCache: CacheEntry<{ quote: ComexQuote; tenMinCandles: ComexCandle[] }> | null = null;

const inFlight = new Map<string, Promise<unknown>>();

function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}

async function getYtdDailyData(force = false) {
  const now = Date.now();
  if (!force && ytdDailyCache && now < ytdDailyCache.expiresAt) {
    return ytdDailyCache.data;
  }
  return dedupe('ytd-daily', async () => {
    try {
      const raw = await fetchYahooChart('1d', 'ytd');
      const parsed = extractRawBars(raw);
      const bars = parsed.bars.map((b) => ({ ...b, timeLabel: b.date }));
      const data = { quote: parsed.quote, bars };
      ytdDailyCache = { data, expiresAt: Date.now() + 30_000 };
      return data;
    } catch (err) {
      if (ytdDailyCache) return ytdDailyCache.data;
      throw err;
    }
  });
}

async function getSixtyDayTenMinData(force = false) {
  const now = Date.now();
  if (!force && sixtyDayTenMinCache && now < sixtyDayTenMinCache.expiresAt) {
    return sixtyDayTenMinCache.data;
  }
  return dedupe('60d-5m', async () => {
    try {
      const raw = await fetchYahooChart('5m', '60d');
      const parsed = extractRawBars(raw);
      const candles = aggregateToTenMinuteCandles(parsed.bars);
      const data = { quote: parsed.quote, candles };
      sixtyDayTenMinCache = { data, expiresAt: Date.now() + 25_000 };
      return data;
    } catch (err) {
      if (sixtyDayTenMinCache) return sixtyDayTenMinCache.data;
      throw err;
    }
  });
}

async function getYtdHourlyData(force = false) {
  const now = Date.now();
  if (!force && ytdHourlyCache && now < ytdHourlyCache.expiresAt) {
    return ytdHourlyCache.data;
  }
  return dedupe('ytd-1h', async () => {
    try {
      const raw = await fetchYahooChart('1h', 'ytd');
      const parsed = extractRawBars(raw);
      ytdHourlyCache = { data: parsed.bars, expiresAt: Date.now() + 300_000 };
      return parsed.bars;
    } catch (err) {
      if (ytdHourlyCache) return ytdHourlyCache.data;
      throw err;
    }
  });
}

async function getLiveTodayData(force = false) {
  const now = Date.now();
  if (!force && liveTodayCache && now < liveTodayCache.expiresAt) {
    return liveTodayCache.data;
  }
  return dedupe('live-2d', async () => {
    try {
      const raw = await fetchYahooChart('1m', '2d');
      const parsed = extractRawBars(raw);
      const tenMinCandles = aggregateToTenMinuteCandles(parsed.bars);
      if (tenMinCandles.length > 0 && parsed.quote.regularMarketPrice > 0) {
        const lastIdx = tenMinCandles.length - 1;
        const last = tenMinCandles[lastIdx];
        const livePrice = parsed.quote.regularMarketPrice;
        tenMinCandles[lastIdx] = {
          ...last,
          close: livePrice,
          high: Math.max(last.high, livePrice),
          low: Math.min(last.low, livePrice),
        };
      }
      const data = { quote: parsed.quote, tenMinCandles };
      liveTodayCache = { data, expiresAt: Date.now() + 15_000 };
      return data;
    } catch (err) {
      if (liveTodayCache) return liveTodayCache.data;
      throw err;
    }
  });
}

async function buildYtdPayload(force = false): Promise<ComexYtdResponse> {
  const [daily, sixtyDay, live] = await Promise.all([
    getYtdDailyData(force),
    getSixtyDayTenMinData(force),
    getLiveTodayData(force),
  ]);

  const tenMinDatesSet = new Set<string>();
  for (const c of sixtyDay.candles) {
    tenMinDatesSet.add(c.date);
  }
  for (const c of live.tenMinCandles) {
    tenMinDatesSet.add(c.date);
  }
  const tenMinAvailableDates = Array.from(tenMinDatesSet).sort();

  // Always prefer the freshest 1m live quote
  const quote =
    live.quote.marketTime >= sixtyDay.quote.marketTime && live.quote.marketTime >= daily.quote.marketTime
      ? live.quote
      : sixtyDay.quote.marketTime >= daily.quote.marketTime
        ? sixtyDay.quote
        : daily.quote;

  return {
    quote,
    dailyCandles: daily.bars,
    tenMinAvailableDates,
    yearStartDate: daily.bars[0]?.date ?? `${new Date().getFullYear()}-01-01`,
    latestDate: daily.bars[daily.bars.length - 1]?.date ?? formatNyDate(Math.floor(Date.now() / 1000)),
  };
}

async function buildDayPayload(requestedDate: string, force = false): Promise<ComexDayResponse> {
  const sixtyDay = await getSixtyDayTenMinData(force);
  const tenMinMinDate = sixtyDay.candles[0]?.date ?? null;
  const tenMinForDate = sixtyDay.candles.filter((c) => c.date === requestedDate);

  if (tenMinForDate.length > 0 || (tenMinMinDate && requestedDate >= tenMinMinDate)) {
    // Also check ultra-fresh live 2d feed if it's the most recent trading day
    const live = await getLiveTodayData(force);
    const liveForDate = live.tenMinCandles.filter((c) => c.date === requestedDate);
    const mergedMap = new Map<number, ComexCandle>();
    for (const c of tenMinForDate) mergedMap.set(c.timestamp, c);
    for (const c of liveForDate) mergedMap.set(c.timestamp, c);
    const candles = Array.from(mergedMap.values()).sort((a, b) => a.timestamp - b.timestamp);

    return {
      date: requestedDate,
      granularity: '10m',
      candles,
      quote: live.quote,
      tenMinMinDate,
    };
  }

  // Fallback for Jan-Sep YTD dates outside Yahoo's 60-day 5m window: real 1h COMEX bars
  const [hourly, live] = await Promise.all([
    getYtdHourlyData(force),
    getLiveTodayData(force),
  ]);
  const hourlyForDate = hourly.filter((c) => c.date === requestedDate);

  return {
    date: requestedDate,
    granularity: '1h',
    candles: hourlyForDate,
    quote: live.quote,
    tenMinMinDate,
  };
}

const LIVE_UPDATE_INTERVAL_MS = 60_000;

async function buildStreamPayload(force = false): Promise<ComexStreamPayload> {
  const [live, daily] = await Promise.all([
    getLiveTodayData(force),
    getYtdDailyData(force),
  ]);
  const todayDate =
    daily.bars[daily.bars.length - 1]?.date ??
    live.tenMinCandles[live.tenMinCandles.length - 1]?.date ??
    formatNyDate(Math.floor(Date.now() / 1000));

  const todayTenMinCandles = live.tenMinCandles.filter((c) => c.date === todayDate);
  const rawLatestDaily = daily.bars[daily.bars.length - 1] ?? null;
  const latestDailyCandle =
    rawLatestDaily && rawLatestDaily.date === todayDate && live.quote.regularMarketPrice > 0
      ? {
          ...rawLatestDaily,
          close: live.quote.regularMarketPrice,
          high: Math.max(rawLatestDaily.high, live.quote.dayHigh, live.quote.regularMarketPrice),
          low: Math.min(rawLatestDaily.low, live.quote.dayLow, live.quote.regularMarketPrice),
          volume: Math.max(rawLatestDaily.volume, live.quote.dayVolume),
        }
      : rawLatestDaily;

  return {
    quote: live.quote,
    latestDailyCandle,
    todayDate,
    todayTenMinCandles,
    updateIntervalSec: 60,
    serverTime: Date.now(),
  };
}

async function collectCatalogDaySessions(force = false) {
  const [daily, sixtyDay, hourly, live] = await Promise.all([
    getYtdDailyData(force),
    getSixtyDayTenMinData(force),
    getYtdHourlyData(force),
    getLiveTodayData(force),
  ]);

  const tenMinByDate = new Map<string, ComexCandle[]>();
  for (const c of sixtyDay.candles) {
    const arr = tenMinByDate.get(c.date);
    if (arr) arr.push(c);
    else tenMinByDate.set(c.date, [c]);
  }
  for (const c of live.tenMinCandles) {
    const arr = tenMinByDate.get(c.date) ?? [];
    const idx = arr.findIndex((x) => x.timestamp === c.timestamp);
    if (idx >= 0) arr[idx] = c;
    else arr.push(c);
    tenMinByDate.set(c.date, arr);
  }

  const hourlyByDate = new Map<string, ComexCandle[]>();
  for (const c of hourly) {
    const arr = hourlyByDate.get(c.date);
    if (arr) arr.push(c);
    else hourlyByDate.set(c.date, [c]);
  }

  const effectiveDailyBars = daily.bars.map((bar, idx) => {
    if (idx === daily.bars.length - 1 && live.quote.regularMarketPrice > 0) {
      return { ...bar, close: live.quote.regularMarketPrice };
    }
    return bar;
  });

  const sessions: Array<{
    date: string;
    granularity: '10m' | '1h';
    candles: ComexCandle[];
    nextMove: ReturnType<typeof computeNextDayDirection>;
    nextDate: string | null;
  }> = [];

  for (let i = effectiveDailyBars.length - 1; i >= 0; i--) {
    const dayBar = effectiveDailyBars[i];
    const nextBar = i + 1 < effectiveDailyBars.length ? effectiveDailyBars[i + 1] : null;
    const tenMin = tenMinByDate.get(dayBar.date);
    const useTenMin = Boolean(tenMin && tenMin.length > 0);
    const candles = useTenMin
      ? [...tenMin!].sort((a, b) => a.timestamp - b.timestamp)
      : [...(hourlyByDate.get(dayBar.date) ?? [dayBar])].sort((a, b) => a.timestamp - b.timestamp);

    sessions.push({
      date: dayBar.date,
      granularity: useTenMin ? '10m' : '1h',
      candles,
      nextMove: computeNextDayDirection(dayBar.close, nextBar ? nextBar.close : null),
      nextDate: nextBar ? nextBar.date : null,
    });
  }

  return sessions;
}

async function buildCylinderCatalog(force = false): Promise<ComexCylinderCatalogResponse> {
  const sessions = await collectCatalogDaySessions(force);
  const rows: CylinderFigureCatalogRow[] = [];
  const uniqueNames = new Set<string>();

  for (const s of sessions) {
    const row = analyzeComexDayCylinder(s.date, s.candles, s.granularity, {
      direction: s.nextMove.direction,
      changePct: s.nextMove.changePct,
      nextDate: s.nextDate,
    });
    rows.push(row);
    uniqueNames.add(row.abstractName);
  }

  return {
    rows,
    uniqueShapes: uniqueNames.size,
    totalDays: rows.length,
    generatedAt: Date.now(),
  };
}

async function buildShadowCatalog(force = false): Promise<ComexShadowCatalogResponse> {
  const sessions = await collectCatalogDaySessions(force);
  const rows: CylinderShadowCatalogRow[] = [];
  const uniqueProfiles = new Set<string>();

  for (const s of sessions) {
    const row = analyzeComexDayShadows(s.date, s.candles, s.granularity, {
      direction: s.nextMove.direction,
      changePct: s.nextMove.changePct,
      nextDate: s.nextDate,
    });
    rows.push(row);
    uniqueProfiles.add(row.shadowName);
  }

  return {
    rows,
    uniqueProfiles: uniqueProfiles.size,
    totalDays: rows.length,
    generatedAt: Date.now(),
  };
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', symbol: SYMBOL, exchange: 'COMEX' });
  });

  app.get('/api/comex-gold/ytd', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const payload = await buildYtdPayload(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      console.error('Failed to fetch COMEX Gold YTD:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch COMEX Gold YTD data',
      });
    }
  });

  app.get('/api/comex-gold/day', async (req, res) => {
    const dateParam = typeof req.query.date === 'string' ? req.query.date : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      res.status(400).json({ error: 'Invalid or missing date query param (YYYY-MM-DD)' });
      return;
    }

    try {
      const force = req.query.force === '1';
      const payload = await buildDayPayload(dateParam, force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      console.error(`Failed to fetch COMEX Gold day ${dateParam}:`, err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch COMEX Gold intraday data',
      });
    }
  });

  app.get('/api/comex-gold/cylinder-catalog', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const payload = await buildCylinderCatalog(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      console.error('Failed to build COMEX Gold 3D figure catalog:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to analyze COMEX Gold 3D figures',
      });
    }
  });

  app.get('/api/comex-gold/shadow-catalog', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const payload = await buildShadowCatalog(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      console.error('Failed to build COMEX Gold 3D shadow catalog:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to analyze COMEX Gold 3D shadows',
      });
    }
  });

  app.get('/api/comex-gold/live', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const payload = await buildStreamPayload(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      console.error('Failed to fetch live COMEX Gold quote:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch live COMEX Gold price',
      });
    }
  });

  app.get('/api/comex-gold/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;

    const pushUpdate = async (forceRefresh: boolean) => {
      if (closed) return;
      try {
        const payload = await buildStreamPayload(forceRefresh);
        if (!closed) {
          res.write(`event: tick\ndata: ${JSON.stringify(payload)}\n\n`);
        }
      } catch (err) {
        if (!closed) {
          res.write(
            `event: stream-error\ndata: ${JSON.stringify({
              message: err instanceof Error ? err.message : 'Upstream COMEX fetch error',
            })}\n\n`,
          );
        }
      }
    };

    await pushUpdate(true);
    const intervalId = setInterval(() => {
      void pushUpdate(true);
    }, LIVE_UPDATE_INTERVAL_MS);

    const keepaliveId = setInterval(() => {
      if (!closed) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);

    req.on('close', () => {
      closed = true;
      clearInterval(intervalId);
      clearInterval(keepaliveId);
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`COMEX Gold server running at http://0.0.0.0:${PORT}`);
  });
}

void startServer();
