import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ComexCandle } from '../types/comexGold';

interface CandlestickCanvasChartProps {
  candles: ComexCandle[];
  mode: 'daily' | 'intraday';
  selectedDate?: string;
  livePrice?: number | null;
  showVwap?: boolean;
  onSelectCandle?: (candle: ComexCandle) => void;
  emptyMessage?: string;
}

const PAD_TOP = 16;
const PAD_BOTTOM = 26;
const PAD_LEFT = 12;
const PAD_RIGHT = 72;

export const CandlestickCanvasChart: React.FC<CandlestickCanvasChartProps> = ({
  candles,
  mode,
  selectedDate,
  livePrice,
  showVwap = true,
  onSelectCandle,
  emptyMessage = 'No COMEX Gold trading bars available for this range.',
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Visible index window [startIdx, endIdx) for smooth zoom & pan
  const [viewRange, setViewRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: Math.max(1, candles.length),
  });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [crosshairPos, setCrosshairPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startRangeStart: number;
    startRangeEnd: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startRangeStart: 0,
    startRangeEnd: 0,
    moved: false,
  });

  // Reset visible window smoothly when the underlying candle series identity/length changes meaningfully
  const seriesKey = `${mode}:${candles[0]?.timestamp ?? 0}:${candles.length > 0 ? candles[0].date : ''}`;
  const prevSeriesKeyRef = useRef<string>('');
  useEffect(() => {
    if (prevSeriesKeyRef.current !== seriesKey) {
      prevSeriesKeyRef.current = seriesKey;
      setViewRange({ start: 0, end: Math.max(1, candles.length) });
      setHoverIdx(null);
    } else {
      // Live candle appended at end: keep right edge pinned if already viewing end
      setViewRange((prev) => {
        if (candles.length === 0) return { start: 0, end: 1 };
        const wasAtEnd = prev.end >= candles.length - 2;
        if (wasAtEnd) {
          const span = Math.max(10, prev.end - prev.start);
          const end = candles.length;
          const start = Math.max(0, end - span);
          return { start, end };
        }
        return {
          start: Math.min(prev.start, Math.max(0, candles.length - 1)),
          end: Math.min(prev.end, candles.length),
        };
      });
    }
  }, [seriesKey, candles.length]);

  // Precompute cumulative VWAP series for intraday mode
  const vwapSeries = useMemo(() => {
    if (!showVwap || candles.length === 0) return [];
    let pvSum = 0;
    let volSum = 0;
    return candles.map((c) => {
      const typical = (c.high + c.low + c.close) / 3;
      const v = Math.max(1, c.volume);
      pvSum += typical * v;
      volSum += v;
      return pvSum / volSum;
    });
  }, [candles, showVwap]);

  // Draw crisp high-DPI canvas whenever data, viewport range, or hover changes
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;

    const render = () => {
      const width = wrapper.clientWidth;
      const height = wrapper.clientHeight;
      if (width <= 0 || height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = '#070a0f';
      ctx.fillRect(0, 0, width, height);

      const plotW = Math.max(40, width - PAD_LEFT - PAD_RIGHT);
      const plotH = Math.max(40, height - PAD_TOP - PAD_BOTTOM);
      const priceAreaH = plotH * 0.78;
      const volTop = PAD_TOP + priceAreaH + 8;
      const volH = Math.max(18, plotH - priceAreaH - 8);

      const startIdx = Math.max(0, Math.min(viewRange.start, Math.max(0, candles.length - 1)));
      const endIdx = Math.max(startIdx + 1, Math.min(viewRange.end, candles.length));
      const visible = candles.slice(startIdx, endIdx);

      if (visible.length === 0) {
        ctx.restore();
        return;
      }

      let minPrice = Number.POSITIVE_INFINITY;
      let maxPrice = Number.NEGATIVE_INFINITY;
      let maxVol = 1;

      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        if (c.low < minPrice) minPrice = c.low;
        if (c.high > maxPrice) maxPrice = c.high;
        if (c.volume > maxVol) maxVol = c.volume;
        if (showVwap && vwapSeries[startIdx + i] !== undefined) {
          const vwapVal = vwapSeries[startIdx + i];
          if (vwapVal < minPrice) minPrice = vwapVal;
          if (vwapVal > maxPrice) maxPrice = vwapVal;
        }
      }

      if (livePrice && Number.isFinite(livePrice) && endIdx >= candles.length - 1) {
        if (livePrice < minPrice) minPrice = livePrice;
        if (livePrice > maxPrice) maxPrice = livePrice;
      }

      const rawSpan = Math.max(0.5, maxPrice - minPrice);
      minPrice -= rawSpan * 0.06;
      maxPrice += rawSpan * 0.06;
      const priceSpan = maxPrice - minPrice;

      const priceToY = (p: number) => PAD_TOP + ((maxPrice - p) / priceSpan) * priceAreaH;
      const stepX = plotW / visible.length;
      const bodyW = Math.max(1.5, Math.min(14, stepX * 0.64));

      // Horizontal price grid & right-axis labels
      const gridLines = 5;
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';

      for (let g = 0; g <= gridLines; g++) {
        const ratio = g / gridLines;
        const p = maxPrice - ratio * priceSpan;
        const y = PAD_TOP + ratio * priceAreaH;

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, y);
        ctx.lineTo(PAD_LEFT + plotW, y);
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'left';
        ctx.fillText(`$${p.toFixed(1)}`, PAD_LEFT + plotW + 8, y);
      }

      // Vertical time grid & X-axis labels
      const labelStep = Math.max(1, Math.ceil(visible.length / Math.max(4, Math.floor(plotW / 95))));
      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        const cx = PAD_LEFT + (i + 0.5) * stepX;

        if (i % labelStep === 0) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, PAD_TOP);
          ctx.lineTo(cx, PAD_TOP + plotH);
          ctx.stroke();

          ctx.fillStyle = '#64748b';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const label = mode === 'daily' ? c.date.slice(5) : c.timeLabel;
          ctx.fillText(label, cx, PAD_TOP + plotH + 6);
        }

        // Highlight selected date column in daily chart
        if (mode === 'daily' && selectedDate && c.date === selectedDate) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
          ctx.fillRect(cx - Math.max(2, stepX * 0.5), PAD_TOP, Math.max(4, stepX), plotH);
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, PAD_TOP);
          ctx.lineTo(cx, PAD_TOP + plotH);
          ctx.stroke();
        }
      }

      // Volume separator line
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, volTop - 4);
      ctx.lineTo(PAD_LEFT + plotW, volTop - 4);
      ctx.stroke();

      // Draw candles & volume bars
      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        const cx = PAD_LEFT + (i + 0.5) * stepX;
        const isBull = c.close >= c.open;

        // Volume bar
        const vBarH = Math.max(1, (c.volume / maxVol) * volH);
        ctx.fillStyle = isBull ? 'rgba(16, 185, 129, 0.34)' : 'rgba(244, 63, 94, 0.34)';
        ctx.fillRect(cx - bodyW / 2, volTop + volH - vBarH, bodyW, vBarH);

        // Wick
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        ctx.strokeStyle = isBull ? '#34d399' : '#fb7185';
        ctx.lineWidth = Math.max(1, Math.min(2, bodyW * 0.22));
        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        // Body
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const yTop = Math.min(yOpen, yClose);
        const bHeight = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillStyle = isBull ? '#10b981' : '#f43f5e';
        ctx.fillRect(cx - bodyW / 2, yTop, bodyW, bHeight);
      }

      // VWAP overlay line
      if (showVwap && vwapSeries.length > 0) {
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < visible.length; i++) {
          const v = vwapSeries[startIdx + i];
          const cx = PAD_LEFT + (i + 0.5) * stepX;
          const cy = priceToY(v);
          if (i === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }

      // Live COMEX price reference line & badge on right price axis
      if (livePrice && Number.isFinite(livePrice)) {
        const ly = priceToY(livePrice);
        if (ly >= PAD_TOP && ly <= PAD_TOP + priceAreaH) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(PAD_LEFT, ly);
          ctx.lineTo(PAD_LEFT + plotW, ly);
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = '#f59e0b';
          ctx.fillRect(PAD_LEFT + plotW + 2, ly - 9, PAD_RIGHT - 6, 18);
          ctx.fillStyle = '#070a0f';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`$${livePrice.toFixed(1)}`, PAD_LEFT + plotW + 6, ly);
        }
      }

      // Interactive Crosshair
      if (hoverIdx !== null && hoverIdx >= startIdx && hoverIdx < endIdx && crosshairPos) {
        const localIdx = hoverIdx - startIdx;
        const cx = PAD_LEFT + (localIdx + 0.5) * stepX;

        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, PAD_TOP);
        ctx.lineTo(cx, PAD_TOP + plotH);
        ctx.stroke();

        if (crosshairPos.y >= PAD_TOP && crosshairPos.y <= PAD_TOP + priceAreaH) {
          ctx.beginPath();
          ctx.moveTo(PAD_LEFT, crosshairPos.y);
          ctx.lineTo(PAD_LEFT + plotW, crosshairPos.y);
          ctx.stroke();

          const cursorPrice = maxPrice - ((crosshairPos.y - PAD_TOP) / priceAreaH) * priceSpan;
          ctx.setLineDash([]);
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(PAD_LEFT + plotW + 2, crosshairPos.y - 9, PAD_RIGHT - 6, 18);
          ctx.fillStyle = '#f8fafc';
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`$${cursorPrice.toFixed(1)}`, PAD_LEFT + plotW + 6, crosshairPos.y);
        }
        ctx.restore();
      }

      ctx.restore();
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [candles, viewRange, hoverIdx, crosshairPos, selectedDate, livePrice, showVwap, vwapSeries, mode]);

  const startIdx = Math.max(0, Math.min(viewRange.start, Math.max(0, candles.length - 1)));
  const endIdx = Math.max(startIdx + 1, Math.min(viewRange.end, candles.length));
  const hoveredCandle =
    hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1] ?? null;

  const getIndexAtX = (clientX: number): number | null => {
    const wrapper = wrapperRef.current;
    if (!wrapper || candles.length === 0) return null;
    const rect = wrapper.getBoundingClientRect();
    const plotW = Math.max(40, rect.width - PAD_LEFT - PAD_RIGHT);
    const relX = clientX - rect.left - PAD_LEFT;
    if (relX < 0 || relX > plotW) return null;
    const visibleCount = Math.max(1, endIdx - startIdx);
    const localIdx = Math.min(visibleCount - 1, Math.max(0, Math.floor((relX / plotW) * visibleCount)));
    return startIdx + localIdx;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startRangeStart: startIdx,
      startRangeEnd: endIdx,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    setCrosshairPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });

    if (dragRef.current.active && candles.length > 0) {
      const dx = e.clientX - dragRef.current.startX;
      if (Math.abs(dx) > 4) dragRef.current.moved = true;
      const plotW = Math.max(40, rect.width - PAD_LEFT - PAD_RIGHT);
      const span = dragRef.current.startRangeEnd - dragRef.current.startRangeStart;
      const shiftBars = Math.round((-dx / plotW) * span);
      const nextStart = Math.max(0, Math.min(candles.length - span, dragRef.current.startRangeStart + shiftBars));
      const nextEnd = Math.min(candles.length, nextStart + span);
      setViewRange({ start: nextStart, end: nextEnd });
      return;
    }

    const idx = getIndexAtX(e.clientX);
    setHoverIdx(idx);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!wasMoved && onSelectCandle) {
      const idx = getIndexAtX(e.clientX);
      if (idx !== null && candles[idx]) {
        onSelectCandle(candles[idx]);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (candles.length <= 10) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const plotW = Math.max(40, rect.width - PAD_LEFT - PAD_RIGHT);
    const anchorRatio = Math.max(0, Math.min(1, (e.clientX - rect.left - PAD_LEFT) / plotW));

    const currentSpan = endIdx - startIdx;
    const zoomFactor = e.deltaY > 0 ? 1.18 : 0.84;
    const nextSpan = Math.max(12, Math.min(candles.length, Math.round(currentSpan * zoomFactor)));
    const anchorIdx = startIdx + anchorRatio * currentSpan;
    let nextStart = Math.round(anchorIdx - anchorRatio * nextSpan);
    nextStart = Math.max(0, Math.min(candles.length - nextSpan, nextStart));
    setViewRange({ start: nextStart, end: nextStart + nextSpan });
  };

  if (candles.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#070a0f] px-6 text-center text-sm text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const isHoverBull = hoveredCandle ? hoveredCandle.close >= hoveredCandle.open : true;

  return (
    <div ref={wrapperRef} className="relative h-full w-full overflow-hidden bg-[#070a0f]">
      {/* OHLCV Readout Strip */}
      {hoveredCandle && (
        <div className="pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded bg-[#0c111a]/90 border border-slate-800/80 px-2.5 py-1 text-[11px] font-mono-tabular">
          <span className="text-slate-300 font-semibold">
            {mode === 'daily' ? hoveredCandle.date : `${hoveredCandle.date} ${hoveredCandle.timeLabel} ET`}
          </span>
          <span className="text-slate-400">
            O <span className="text-slate-100">${hoveredCandle.open.toFixed(2)}</span>
          </span>
          <span className="text-slate-400">
            H <span className="text-slate-100">${hoveredCandle.high.toFixed(2)}</span>
          </span>
          <span className="text-slate-400">
            L <span className="text-slate-100">${hoveredCandle.low.toFixed(2)}</span>
          </span>
          <span className="text-slate-400">
            C{' '}
            <span className={isHoverBull ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              ${hoveredCandle.close.toFixed(2)}
            </span>
          </span>
          <span className="text-slate-400">
            Vol <span className="text-amber-300">{hoveredCandle.volume.toLocaleString()}</span>
          </span>
        </div>
      )}

      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoverIdx(null);
          setCrosshairPos(null);
          dragRef.current.active = false;
        }}
        onWheel={handleWheel}
        className="block h-full w-full cursor-crosshair touch-none"
      />
    </div>
  );
};
