export interface MinuteCandle {
  minute: number; // 0..59
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isBullish: boolean;
}

export interface HourlySession {
  id: string;
  ticker: string;
  sessionLabel: string;
  timeRange: string;
  startHour: number;
  startMinute: number;
  candles: MinuteCandle[];
  startPrice: number; // Minute 0 Open
  endPrice: number; // Minute 59 Close
  minPrice: number; // 60m Low
  maxPrice: number; // 60m High
  totalVolume: number; // Sum of 60 minute volumes
  vwap: number;
  regimeNote: string;
}

export type VolumeHeightBasis = 'start-end' | 'full-range';

export interface CylindricalMappingConfig {
  /** World height of the full 60m [minPrice, maxPrice] envelope */
  envelopeWorldHeight: number;
  /** Y offset above the chronometer plinth */
  baseY: number;
  /** Calibration constant k_V in cubic world units per 1M shares */
  volumeScalePerMillion: number;
  /** Which height defines V = pi * R^2 * H */
  heightBasis: VolumeHeightBasis;
  /** Interactive multiplier for hourly volume exploration */
  volumeMultiplier: number;
  /** Interactive multiplier for price spread exploration */
  spreadMultiplier: number;
}

export interface CylindricalMetrics {
  startPrice: number;
  endPrice: number;
  minPrice: number;
  maxPrice: number;
  vwap: number;
  effectiveTotalVolume: number;
  yStart: number;
  yEnd: number;
  yMin: number;
  yMax: number;
  yVwap: number;
  yDrumBottom: number;
  yDrumTop: number;
  drumHeight: number;
  /** Exact geometric radius R such that pi * R^2 * drumHeight = targetCylinderVolume */
  radius: number;
  /** Target geometric volume (world^3) proportional to hourly trading volume */
  cylinderVolume: number;
  isBullishHour: boolean;
  priceDelta: number;
  priceDeltaPct: number;
  /** Shares per $1 of net start-to-end move */
  liquidityDensity: number;
  priceToY: (price: number) => number;
  minuteToAngle: (minute: number) => number;
}

// Deterministic Mulberry32 PRNG so each session has crisp reproducible candles
function createPrng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SessionSpec {
  id: string;
  ticker: string;
  sessionLabel: string;
  timeRange: string;
  startHour: number;
  startMinute: number;
  seed: number;
  initialPrice: number;
  driftPerMin: number;
  volatility: number;
  baseVolumePerMin: number;
  volumeWaveAmp: number;
  regimeNote: string;
}

const SESSION_SPECS: SessionSpec[] = [
  {
    id: 'nvda-open',
    ticker: 'NVDA',
    sessionLabel: 'Opening Momentum',
    timeRange: '09:30 – 10:29 EST',
    startHour: 9,
    startMinute: 30,
    seed: 104729,
    initialPrice: 138.4,
    driftPerMin: 0.048,
    volatility: 0.24,
    baseVolumePerMin: 215000,
    volumeWaveAmp: 0.72,
    regimeNote: 'High opening auction volume with strong upward displacement from start to end price.',
  },
  {
    id: 'aapl-midday',
    ticker: 'AAPL',
    sessionLabel: 'Midday Compression',
    timeRange: '12:00 – 12:59 EST',
    startHour: 12,
    startMinute: 0,
    seed: 229417,
    initialPrice: 224.8,
    driftPerMin: 0.011,
    volatility: 0.09,
    baseVolumePerMin: 165000,
    volumeWaveAmp: 0.35,
    regimeNote: 'Narrow start-to-end price delta with steady volume produces a wider, compressed drum.',
  },
  {
    id: 'tsla-reversal',
    ticker: 'TSLA',
    sessionLabel: 'Afternoon Selloff',
    timeRange: '14:00 – 14:59 EST',
    startHour: 14,
    startMinute: 0,
    seed: 391843,
    initialPrice: 346.2,
    driftPerMin: -0.056,
    volatility: 0.34,
    baseVolumePerMin: 268000,
    volumeWaveAmp: 0.88,
    regimeNote: 'Heavy distribution volume drives net negative Y-coordinate shift (End < Start).',
  },
  {
    id: 'msft-close',
    ticker: 'MSFT',
    sessionLabel: 'Closing Auction Surge',
    timeRange: '15:00 – 15:59 EST',
    startHour: 15,
    startMinute: 0,
    seed: 518291,
    initialPrice: 441.5,
    driftPerMin: 0.029,
    volatility: 0.16,
    baseVolumePerMin: 295000,
    volumeWaveAmp: 1.05,
    regimeNote: 'Late-hour institutional volume spike expands cylinder radius while price climbs steadily.',
  },
];

function formatMinuteLabel(startHour: number, startMinute: number, offsetMin: number): string {
  const totalMins = startHour * 60 + startMinute + offsetMin;
  const hh = Math.floor(totalMins / 60) % 24;
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function buildHourlySessions(): HourlySession[] {
  return SESSION_SPECS.map((spec) => {
    const rand = createPrng(spec.seed);
    const candles: MinuteCandle[] = [];
    let currentPrice = spec.initialPrice;
    let totalVolume = 0;
    let pvSum = 0;
    let minPrice = Number.POSITIVE_INFINITY;
    let maxPrice = Number.NEGATIVE_INFINITY;

    for (let m = 0; m < 60; m++) {
      const open = currentPrice;
      // U-shaped intraday activity + realistic micro-bursts
      const uShape = 1 + spec.volumeWaveAmp * (Math.pow((m - 29.5) / 29.5, 2) + 0.15 * Math.sin(m * 0.42));
      const shock = (rand() - 0.5) * 2 * spec.volatility;
      const trend = spec.driftPerMin * (0.75 + 0.5 * Math.sin(m * 0.12));
      const close = Math.max(1, Number((open + trend + shock).toFixed(2)));

      const wickUp = Math.abs(rand() * spec.volatility * 0.85);
      const wickDown = Math.abs(rand() * spec.volatility * 0.85);
      const high = Number((Math.max(open, close) + wickUp).toFixed(2));
      const low = Number(Math.max(1, Math.min(open, close) - wickDown).toFixed(2));

      // Volume surges on larger price impulse candles
      const candleMoveFactor = 1 + Math.abs(close - open) / Math.max(0.05, spec.volatility);
      const volume = Math.round(spec.baseVolumePerMin * uShape * (0.65 + 0.7 * rand()) * (0.75 + 0.35 * candleMoveFactor));

      const typicalPrice = (high + low + close) / 3;
      pvSum += typicalPrice * volume;
      totalVolume += volume;

      if (low < minPrice) minPrice = low;
      if (high > maxPrice) maxPrice = high;

      candles.push({
        minute: m,
        timeLabel: formatMinuteLabel(spec.startHour, spec.startMinute, m),
        open,
        high,
        low,
        close,
        volume,
        isBullish: close >= open,
      });

      currentPrice = close;
    }

    return {
      id: spec.id,
      ticker: spec.ticker,
      sessionLabel: spec.sessionLabel,
      timeRange: spec.timeRange,
      startHour: spec.startHour,
      startMinute: spec.startMinute,
      candles,
      startPrice: candles[0].open,
      endPrice: candles[59].close,
      minPrice,
      maxPrice,
      totalVolume,
      vwap: Number((pvSum / totalVolume).toFixed(2)),
      regimeNote: spec.regimeNote,
    };
  });
}

export function getTransformedCandles(
  session: HourlySession,
  volumeMultiplier: number,
  spreadMultiplier: number,
): {
  candles: MinuteCandle[];
  startPrice: number;
  endPrice: number;
  minPrice: number;
  maxPrice: number;
  totalVolume: number;
  vwap: number;
} {
  const anchor = session.startPrice;
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let totalVolume = 0;
  let pvSum = 0;

  const candles = session.candles.map((c) => {
    const scalePrice = (p: number) => Number((anchor + (p - anchor) * spreadMultiplier).toFixed(2));
    const open = scalePrice(c.open);
    const high = scalePrice(c.high);
    const low = scalePrice(c.low);
    const close = scalePrice(c.close);
    const volume = Math.round(c.volume * volumeMultiplier);

    if (low < minPrice) minPrice = low;
    if (high > maxPrice) maxPrice = high;
    totalVolume += volume;
    pvSum += ((high + low + close) / 3) * volume;

    return {
      ...c,
      open,
      high,
      low,
      close,
      volume,
      isBullish: close >= open,
    };
  });

  return {
    candles,
    startPrice: candles[0]?.open ?? session.startPrice,
    endPrice: candles[candles.length - 1]?.close ?? session.endPrice,
    minPrice: Number.isFinite(minPrice) ? minPrice : session.minPrice,
    maxPrice: Number.isFinite(maxPrice) ? maxPrice : session.maxPrice,
    totalVolume,
    vwap: Number((pvSum / Math.max(1, totalVolume)).toFixed(2)),
  };
}

export function computeCylindricalMetrics(
  session: HourlySession,
  config: CylindricalMappingConfig,
): CylindricalMetrics {
  const transformed = getTransformedCandles(session, config.volumeMultiplier, config.spreadMultiplier);
  const { startPrice, endPrice, minPrice, maxPrice, totalVolume, vwap } = transformed;

  const priceRange = Math.max(0.05, maxPrice - minPrice);
  const priceToY = (price: number) =>
    config.baseY + ((price - minPrice) / priceRange) * config.envelopeWorldHeight;

  const yMin = priceToY(minPrice);
  const yMax = priceToY(maxPrice);
  const yStart = priceToY(startPrice);
  const yEnd = priceToY(endPrice);
  const yVwap = priceToY(vwap);

  const yDrumBottom = config.heightBasis === 'start-end' ? Math.min(yStart, yEnd) : yMin;
  const yDrumTop = config.heightBasis === 'start-end' ? Math.max(yStart, yEnd) : yMax;

  // Enforce a small geometric floor (0.55 units) so a zero-delta hour remains a visible disk rather than singular R -> infinity
  const rawDrumHeight = yDrumTop - yDrumBottom;
  const drumHeight = Math.max(0.55, rawDrumHeight);

  // V_cyl = k_V * (Vol_hour / 1_000_000)
  const effectiveVolumeMillions = totalVolume / 1_000_000;
  const cylinderVolume = Math.max(1.2, effectiveVolumeMillions * config.volumeScalePerMillion);

  // V = pi * R^2 * H  ==>  R = sqrt(V / (pi * H))
  const rawRadius = Math.sqrt(cylinderVolume / (Math.PI * drumHeight));
  const radius = Math.min(3.55, Math.max(0.75, rawRadius));

  const priceDelta = endPrice - startPrice;
  const priceDeltaPct = (priceDelta / startPrice) * 100;
  const liquidityDensity = totalVolume / Math.max(0.05, Math.abs(priceDelta));

  return {
    startPrice,
    endPrice,
    minPrice,
    maxPrice,
    vwap,
    effectiveTotalVolume: totalVolume,
    yStart,
    yEnd,
    yMin,
    yMax,
    yVwap,
    yDrumBottom,
    yDrumTop,
    drumHeight,
    radius,
    cylinderVolume: Math.PI * radius * radius * drumHeight,
    isBullishHour: endPrice >= startPrice,
    priceDelta,
    priceDeltaPct,
    liquidityDensity,
    priceToY,
    minuteToAngle: (minute: number) => (minute / 60) * Math.PI * 2,
  };
}

export interface CylindricalForecastDiagnostics {
  aspectRatio: number; // (2 * R) / drumHeight
  closeLocationValue: number; // -1 (at low) to +1 (at high)
  closeVsVwapPct: number;
  lateQuarterVolumeSharePct: number; // % volume in final 25% of cylinder
  lateQuarterReturnPct: number;
  helixPitchDeg: number; // atan((yEnd - yStart) / (2*pi*R))
  centroidX: number;
  centroidY: number;
  centroidZ: number;
  centroidPrice: number;
  centroidAngleDeg: number;
  biasLabel:
    | 'Bullish Continuation Bias'
    | 'Bearish Supply Pressure'
    | 'Compression / Breakout Watch'
    | 'Exhaustion / Mean-Reversion Watch'
    | 'Balanced Consolidation';
  biasTone: 'bull' | 'bear' | 'neutral';
  rationale: string;
}

export function computeCylindricalDiagnostics(
  session: HourlySession,
  metrics: CylindricalMetrics,
  volumeMultiplier = 1,
  spreadMultiplier = 1,
): CylindricalForecastDiagnostics {
  const { candles, startPrice, endPrice, minPrice, maxPrice, vwap } = getTransformedCandles(
    session,
    volumeMultiplier,
    spreadMultiplier,
  );

  const count = Math.max(1, candles.length);
  const priceSpan = Math.max(0.01, maxPrice - minPrice);
  const closeLocationValue = ((endPrice - minPrice) / priceSpan) * 2 - 1;
  const closeVsVwapPct = vwap > 0 ? ((endPrice - vwap) / vwap) * 100 : 0;

  // 3D Volume-Weighted Center of Mass inside the cylinder
  let sumVol = 0;
  let sumVX = 0;
  let sumVY = 0;
  let sumVZ = 0;
  let sumVPrice = 0;
  let lateVol = 0;

  const lateStartIdx = Math.floor(count * 0.75);

  candles.forEach((c, idx) => {
    const phi = ((idx - (count - 1) / 2) / count) * Math.PI * 2;
    const x = metrics.radius * Math.sin(phi);
    const z = metrics.radius * Math.cos(phi);
    const typicalPrice = (c.high + c.low + c.close) / 3;
    const y = metrics.priceToY(typicalPrice);
    const w = Math.max(1, c.volume);

    sumVol += w;
    sumVX += w * x;
    sumVY += w * y;
    sumVZ += w * z;
    sumVPrice += w * typicalPrice;

    if (idx >= lateStartIdx) {
      lateVol += w;
    }
  });

  const centroidX = sumVX / Math.max(1, sumVol);
  const centroidY = sumVY / Math.max(1, sumVol);
  const centroidZ = sumVZ / Math.max(1, sumVol);
  const centroidPrice = sumVPrice / Math.max(1, sumVol);

  // Convert centroid XZ angle back to 0..360 degree progression
  const rawAngleRad = Math.atan2(centroidX, centroidZ); // -PI..PI centered at 0.5*count
  const centroidAngleDeg = ((rawAngleRad + Math.PI) / (2 * Math.PI)) * 360;

  const lateQuarterVolumeSharePct = (lateVol / Math.max(1, sumVol)) * 100;
  const lateAnchor = candles[lateStartIdx]?.open ?? startPrice;
  const lateQuarterReturnPct = lateAnchor > 0 ? ((endPrice - lateAnchor) / lateAnchor) * 100 : 0;

  const aspectRatio = (2 * metrics.radius) / Math.max(0.1, metrics.drumHeight);
  const circumference = 2 * Math.PI * metrics.radius;
  const helixPitchDeg = (Math.atan2(metrics.yEnd - metrics.yStart, circumference) * 180) / Math.PI;

  // Deterministic geometric regime synthesis
  let biasLabel: CylindricalForecastDiagnostics['biasLabel'] = 'Balanced Consolidation';
  let biasTone: CylindricalForecastDiagnostics['biasTone'] = 'neutral';
  let rationale =
    'Price closed near volume-weighted equilibrium (VWAP) with balanced radial mass across the cylinder.';

  if (aspectRatio >= 1.85 && Math.abs(closeLocationValue) < 0.45) {
    biasLabel = 'Compression / Breakout Watch';
    biasTone = 'neutral';
    rationale = `Wide drum (2R/H = ${aspectRatio.toFixed(2)}) shows heavy volume absorbed in a tight start-to-end Y-range, priming volatility expansion next session.`;
  } else if (aspectRatio <= 0.72 && Math.abs(closeVsVwapPct) > 0.6) {
    biasLabel = 'Exhaustion / Mean-Reversion Watch';
    biasTone = closeVsVwapPct > 0 ? 'bear' : 'bull';
    rationale = `Slender cylinder (2R/H = ${aspectRatio.toFixed(2)}) indicates a large Y-displacement on relatively thin volume, raising next-day reversion risk toward $${vwap.toFixed(1)}.`;
  } else if (closeLocationValue >= 0.32 && closeVsVwapPct >= 0 && lateQuarterReturnPct >= 0) {
    biasLabel = 'Bullish Continuation Bias';
    biasTone = 'bull';
    rationale = `End price ($${endPrice.toFixed(2)}) sits above VWAP ($${vwap.toFixed(2)}) near the upper cap (CLV +${closeLocationValue.toFixed(2)}) with positive final-sector pitch.`;
  } else if (closeLocationValue <= -0.32 && closeVsVwapPct <= 0 && lateQuarterReturnPct <= 0) {
    biasLabel = 'Bearish Supply Pressure';
    biasTone = 'bear';
    rationale = `End price ($${endPrice.toFixed(2)}) closed below volume-weighted center ($${centroidPrice.toFixed(2)}, CLV ${closeLocationValue.toFixed(2)}), leaving overhead supply.`;
  }

  return {
    aspectRatio,
    closeLocationValue,
    closeVsVwapPct,
    lateQuarterVolumeSharePct,
    lateQuarterReturnPct,
    helixPitchDeg,
    centroidX,
    centroidY,
    centroidZ,
    centroidPrice,
    centroidAngleDeg,
    biasLabel,
    biasTone,
    rationale,
  };
}

