import type { HourlySession, MinuteCandle } from '../math/cylindricalChartMath.ts';
import type { ComexCandle } from '../types/comexGold.ts';

/**
 * Converts a real COMEX Gold (GC=F) intraday day's 10-minute or 1-hour candles
 * into a 3D Cylindrical Session so volume (V = pi*R^2*H) and start/end Y coordinates
 * can be inspected in 3D alongside the 2D charts.
 */
export function comexCandlesToCylinderSession(
  date: string,
  candles: ComexCandle[],
  granularity: '10m' | '1h',
): HourlySession {
  if (candles.length === 0) {
    return {
      id: `comex-${date}`,
      ticker: 'GC=F',
      sessionLabel: `COMEX Gold (${granularity})`,
      timeRange: date,
      startHour: 0,
      startMinute: 0,
      candles: [
        {
          minute: 0,
          timeLabel: '00:00',
          open: 0,
          high: 0,
          low: 0,
          close: 0,
          volume: 0,
          isBullish: true,
        },
      ],
      startPrice: 0,
      endPrice: 0,
      minPrice: 0,
      maxPrice: 0,
      totalVolume: 1,
      vwap: 0,
      regimeNote: 'Awaiting COMEX Gold bars.',
    };
  }

  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let totalVolume = 0;
  let pvSum = 0;

  const mapped: MinuteCandle[] = candles.map((c, idx) => {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    const vol = Math.max(1, c.volume);
    totalVolume += vol;
    pvSum += ((c.high + c.low + c.close) / 3) * vol;

    return {
      minute: idx,
      timeLabel: c.timeLabel,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: vol,
      isBullish: c.close >= c.open,
    };
  });

  const first = mapped[0];
  const last = mapped[mapped.length - 1];

  return {
    id: `comex-${date}`,
    ticker: 'GC=F',
    sessionLabel: `COMEX Gold ${granularity === '10m' ? '10m' : '1h'} Session`,
    timeRange: `${date} · ${first.timeLabel}–${last.timeLabel} ET`,
    startHour: 0,
    startMinute: 0,
    candles: mapped,
    startPrice: first.open,
    endPrice: last.close,
    minPrice,
    maxPrice,
    totalVolume: Math.max(1, totalVolume),
    vwap: Number((pvSum / Math.max(1, totalVolume)).toFixed(2)),
    regimeNote: `Live COMEX Gold (GC=F) ${granularity} candles mapped around the 3D volume drum.`,
  };
}
