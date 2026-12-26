import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Cylinder,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Table2,
  X,
} from 'lucide-react';
import { CandlestickCanvasChart } from './components/CandlestickCanvasChart';
import { ControlDock } from './components/ControlDock';
import { FigureCatalogTab } from './components/FigureCatalogTab';
import { MathGuideModal } from './components/MathGuideModal';
import { ShadowCatalogTab } from './components/ShadowCatalogTab';
import {
  analyzeComexDayCylinder,
  DEFAULT_COMEX_CYLINDER_CONFIG,
} from './math/cylinderFigureCatalog';
import { analyzeComexDayShadows } from './math/cylinderShadowCatalog';
import {
  computeCylindricalDiagnostics,
  computeCylindricalMetrics,
  CylindricalMappingConfig,
  getTransformedCandles,
  VolumeHeightBasis,
} from './math/cylindricalChartMath';
import {
  CameraPreset,
  CylindricalChartViewport,
} from './three/CylindricalChartViewport';
import type {
  ComexCandle,
  ComexCylinderCatalogResponse,
  ComexDayResponse,
  ComexQuote,
  ComexShadowCatalogResponse,
  ComexStreamPayload,
  ComexYtdResponse,
} from './types/comexGold';
import { comexCandlesToCylinderSession } from './utils/comexCylinderAdapter';

type WorkspaceView = 'charts' | 'cylinder' | 'catalog' | 'shadows';
type IntradaySessionFilter = 'all' | 'ny-core';

const MONTH_OPTIONS = [
  { id: 'all', label: 'All YTD' },
  { id: '12', label: 'Dec' },
  { id: '11', label: 'Nov' },
  { id: '10', label: 'Oct' },
  { id: '09', label: 'Sep' },
  { id: '08', label: 'Aug' },
  { id: '07', label: 'Jul' },
  { id: '06', label: 'Jun' },
  { id: '05', label: 'May' },
  { id: '04', label: 'Apr' },
  { id: '03', label: 'Mar' },
  { id: '02', label: 'Feb' },
  { id: '01', label: 'Jan' },
];

const DEFAULT_CYLINDER_CONFIG: CylindricalMappingConfig = DEFAULT_COMEX_CYLINDER_CONFIG;

function formatTimeFromUnix(unixSec: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(unixSec * 1000));
  } catch {
    return '--:--:--';
  }
}

export default function App() {
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('charts');

  // COMEX Gold live & YTD state
  const [ytdData, setYtdData] = useState<ComexYtdResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [dayData, setDayData] = useState<ComexDayResponse | null>(null);
  const [quote, setQuote] = useState<ComexQuote | null>(null);
  const [ytdLoading, setYtdLoading] = useState<boolean>(true);
  const [dayLoading, setDayLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [catalogData, setCatalogData] = useState<ComexCylinderCatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [shadowCatalogData, setShadowCatalogData] = useState<ComexShadowCatalogResponse | null>(null);
  const [shadowCatalogLoading, setShadowCatalogLoading] = useState<boolean>(false);
  const [shadowCatalogError, setShadowCatalogError] = useState<string | null>(null);

  // Live streaming controls (once per minute / 60s cadence)
  const [liveEnabled, setLiveEnabled] = useState<boolean>(true);
  const [streamStatus, setStreamStatus] = useState<'connected' | 'reconnecting' | 'paused'>('reconnecting');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [nextUpdateSec, setNextUpdateSec] = useState<number>(60);
  const [priceFlash, setPriceFlash] = useState<'up' | 'down' | null>(null);

  // Filters & 2D chart options
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [onlyTenMinDays, setOnlyTenMinDays] = useState<boolean>(false);
  const [sessionFilter, setSessionFilter] = useState<IntradaySessionFilter>('all');
  const [showVwap, setShowVwap] = useState<boolean>(true);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);

  // 3D Cylinder state
  const [cylinderConfig, setCylinderConfig] = useState<CylindricalMappingConfig>(DEFAULT_CYLINDER_CONFIG);
  const [unwrapTarget, setUnwrapTarget] = useState<number>(0);
  const [radialVolumeEncoding, setRadialVolumeEncoding] = useState<boolean>(true);
  const [showVolumeShell, setShowVolumeShell] = useState<boolean>(true);
  const [showAnalysisVector, setShowAnalysisVector] = useState<boolean>(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('isometric');
  const [cameraPresetNonce, setCameraPresetNonce] = useState<number>(0);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [mathModalOpen, setMathModalOpen] = useState<boolean>(false);

  const selectedDateRef = useRef<string>(selectedDate);
  selectedDateRef.current = selectedDate;
  const prevPriceRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const lastTickReceivedAtRef = useRef<number>(Date.now());
  const backupInFlightRef = useRef<boolean>(false);

  const commitQuote = useCallback((nextQuote: ComexQuote) => {
    setQuote((prev) => {
      if (prev && nextQuote.marketTime < prev.marketTime) {
        return prev;
      }
      const prevPrice = prevPriceRef.current;
      if (prevPrice !== null && nextQuote.regularMarketPrice !== prevPrice) {
        setPriceFlash(nextQuote.regularMarketPrice > prevPrice ? 'up' : 'down');
        if (flashTimerRef.current !== null) {
          window.clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = window.setTimeout(() => {
          setPriceFlash(null);
        }, 900);
      }
      prevPriceRef.current = nextQuote.regularMarketPrice;
      return { ...nextQuote };
    });
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const fetchYtd = useCallback(async (force = false) => {
    try {
      const res = await fetch(
        `/api/comex-gold/ytd?${force ? 'force=1&' : ''}_=${Date.now()}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const json = (await res.json()) as ComexYtdResponse;
      setYtdData(json);
      commitQuote(json.quote);
      setLastUpdatedAt(Date.now());
      setErrorMessage(null);

      setSelectedDate((prev) => {
        if (prev) return prev;
        // Prefer latest day with 10m bars, else latest YTD day
        return (
          json.tenMinAvailableDates[json.tenMinAvailableDates.length - 1] ??
          json.latestDate
        );
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load COMEX Gold YTD feed');
    } finally {
      setYtdLoading(false);
    }
  }, [commitQuote]);

  const fetchDay = useCallback(async (date: string, force = false) => {
    if (!date) return;
    setDayLoading(true);
    try {
      const res = await fetch(
        `/api/comex-gold/day?date=${encodeURIComponent(date)}${force ? '&force=1' : ''}&_=${Date.now()}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const json = (await res.json()) as ComexDayResponse;
      setDayData(json);
      commitQuote(json.quote);
      setLastUpdatedAt(Date.now());
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Unable to load COMEX day ${date}`);
    } finally {
      setDayLoading(false);
    }
  }, [commitQuote]);

  const fetchCatalog = useCallback(async (force = false) => {
    setCatalogLoading(true);
    try {
      const res = await fetch(
        `/api/comex-gold/cylinder-catalog?${force ? 'force=1&' : ''}_=${Date.now()}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const json = (await res.json()) as ComexCylinderCatalogResponse;
      setCatalogData(json);
      setCatalogError(null);
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load 3D figure catalog',
      );
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const fetchShadowCatalog = useCallback(async (force = false) => {
    setShadowCatalogLoading(true);
    try {
      const res = await fetch(
        `/api/comex-gold/shadow-catalog?${force ? 'force=1&' : ''}_=${Date.now()}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const json = (await res.json()) as ComexShadowCatalogResponse;
      setShadowCatalogData(json);
      setShadowCatalogError(null);
    } catch (err) {
      setShadowCatalogError(
        err instanceof Error ? err.message : 'Unable to load 3D shadow catalog',
      );
    } finally {
      setShadowCatalogLoading(false);
    }
  }, []);

  // Initial YTD + 3D figure & shadow catalog load
  useEffect(() => {
    void fetchYtd(false);
    void fetchCatalog(false);
    void fetchShadowCatalog(false);
  }, [fetchYtd, fetchCatalog, fetchShadowCatalog]);

  // Load intraday 10-minute (or 1h archive) candles whenever selectedDate changes
  useEffect(() => {
    if (selectedDate) {
      void fetchDay(selectedDate, false);
      setSelectedSlot(null);
      setHoveredSlot(null);
    }
  }, [selectedDate, fetchDay]);

  const applyStreamPayload = useCallback((payload: ComexStreamPayload) => {
    lastTickReceivedAtRef.current = Date.now();
    setStreamStatus('connected');
    commitQuote(payload.quote);
    setLastUpdatedAt(Date.now());
    setNextUpdateSec(payload.updateIntervalSec || 60);
    setErrorMessage(null);

    // Merge latest daily candle into YTD series
    if (payload.latestDailyCandle) {
      setYtdData((prev) => {
        if (!prev) return prev;
        const list = [...prev.dailyCandles];
        const idx = list.findIndex((c) => c.date === payload.latestDailyCandle!.date);
        if (idx >= 0) list[idx] = payload.latestDailyCandle!;
        else list.push(payload.latestDailyCandle!);

        const tenMinSet = new Set(prev.tenMinAvailableDates);
        tenMinSet.add(payload.todayDate);

        return {
          ...prev,
          quote: payload.quote,
          dailyCandles: list,
          tenMinAvailableDates: Array.from(tenMinSet).sort(),
          latestDate: payload.todayDate,
        };
      });
    }

    // If the user is currently viewing today's 10-minute chart, merge live 10m bars seamlessly
    if (
      selectedDateRef.current === payload.todayDate &&
      payload.todayTenMinCandles.length > 0
    ) {
      setDayData((prev) => {
        if (!prev || prev.date !== payload.todayDate) return prev;
        const map = new Map<number, ComexCandle>();
        for (const c of prev.candles) map.set(c.timestamp, c);
        for (const c of payload.todayTenMinCandles) map.set(c.timestamp, c);
        const merged = Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
        return {
          ...prev,
          granularity: '10m',
          candles: merged,
          quote: payload.quote,
        };
      });
    }

    // Keep today's 3D figure catalog classification synchronized on live ticks
    if (payload.todayTenMinCandles.length > 0) {
      const updatedTodayRow = analyzeComexDayCylinder(
        payload.todayDate,
        payload.todayTenMinCandles,
        '10m',
      );
      setCatalogData((prev) => {
        if (!prev) return prev;
        const rows = [...prev.rows];
        const idx = rows.findIndex((r) => r.date === payload.todayDate);
        if (idx >= 0) {
          rows[idx] = {
            ...updatedTodayRow,
            nextDayDirection: rows[idx].nextDayDirection,
            nextDayChangePct: rows[idx].nextDayChangePct,
            nextDayDate: rows[idx].nextDayDate,
          };
        } else {
          rows.unshift(updatedTodayRow);
        }
        const uniqueShapes = new Set(rows.map((r) => r.abstractName)).size;
        return {
          ...prev,
          rows,
          uniqueShapes,
          totalDays: rows.length,
          generatedAt: Date.now(),
        };
      });

      const updatedTodayShadowRow = analyzeComexDayShadows(
        payload.todayDate,
        payload.todayTenMinCandles,
        '10m',
      );
      setShadowCatalogData((prev) => {
        if (!prev) return prev;
        const rows = [...prev.rows];
        const idx = rows.findIndex((r) => r.date === payload.todayDate);
        if (idx >= 0) {
          rows[idx] = {
            ...updatedTodayShadowRow,
            nextDayDirection: rows[idx].nextDayDirection,
            nextDayChangePct: rows[idx].nextDayChangePct,
            nextDayDate: rows[idx].nextDayDate,
          };
        } else {
          rows.unshift(updatedTodayShadowRow);
        }
        const uniqueProfiles = new Set(rows.map((r) => r.shadowName)).size;
        return {
          ...prev,
          rows,
          uniqueProfiles,
          totalDays: rows.length,
          generatedAt: Date.now(),
        };
      });
    }
  }, [commitQuote]);

  const fetchLiveNow = useCallback(async () => {
    if (backupInFlightRef.current) return;
    backupInFlightRef.current = true;
    try {
      const res = await fetch(`/api/comex-gold/live?force=1&_=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const payload = (await res.json()) as ComexStreamPayload;
      applyStreamPayload(payload);
    } catch {
      // Transient network errors recover on next 60s tick
    } finally {
      backupInFlightRef.current = false;
    }
  }, [applyStreamPayload]);

  // Once-per-minute (60s) online price & candle updates via SSE + 60s fallback poll
  useEffect(() => {
    if (!liveEnabled) {
      setStreamStatus('paused');
      return;
    }

    setStreamStatus('reconnecting');
    setNextUpdateSec(60);
    lastTickReceivedAtRef.current = Date.now();
    const source = new EventSource('/api/comex-gold/stream');

    const handleTick = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as ComexStreamPayload;
        applyStreamPayload(payload);
      } catch {
        // Ignore malformed tick frame
      }
    };

    source.addEventListener('tick', handleTick);
    source.onopen = () => setStreamStatus('connected');
    source.onerror = () => {
      setStreamStatus('reconnecting');
    };

    // Synchronized 1s countdown; triggers live fallback fetch if 60s elapses without an SSE frame
    const tickTimerId = window.setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - lastTickReceivedAtRef.current) / 1000);
      const remaining = Math.max(0, 60 - elapsedSec);
      setNextUpdateSec(remaining);
      if (elapsedSec >= 60) {
        void fetchLiveNow();
      }
    }, 1000);

    return () => {
      source.removeEventListener('tick', handleTick);
      source.close();
      clearInterval(tickTimerId);
    };
  }, [liveEnabled, applyStreamPayload, fetchLiveNow]);

  // Keyboard shortcut 'H' for 3D dock collapse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === 'h' || e.key === 'H') && workspaceView === 'cylinder') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceView]);

  const tenMinSet = useMemo(
    () => new Set(ytdData?.tenMinAvailableDates ?? []),
    [ytdData],
  );

  // Filtered YTD daily ledger (newest first in sidebar for quick access, chronological in chart)
  const filteredDailyLedger = useMemo(() => {
    const all = ytdData?.dailyCandles ?? [];
    return all
      .filter((c) => {
        if (monthFilter !== 'all' && c.date.slice(5, 7) !== monthFilter) return false;
        if (onlyTenMinDays && !tenMinSet.has(c.date)) return false;
        return true;
      })
      .slice()
      .reverse();
  }, [ytdData, monthFilter, onlyTenMinDays, tenMinSet]);

  // Filtered intraday candles (Full 24h COMEX electronic session vs NY Core pit hours 08:20-13:30 ET)
  const visibleIntradayCandles = useMemo(() => {
    const list = dayData?.candles ?? [];
    if (sessionFilter === 'all') return list;
    const nyOnly = list.filter((c) => c.timeLabel >= '08:20' && c.timeLabel <= '13:30');
    return nyOnly.length > 0 ? nyOnly : list;
  }, [dayData, sessionFilter]);

  // Build up to 4 recent COMEX days for 3D cylinder selector/comparison
  const cylinderSession = useMemo(
    () =>
      comexCandlesToCylinderSession(
        dayData?.date ?? selectedDate ?? 'Today',
        visibleIntradayCandles,
        dayData?.granularity ?? '10m',
      ),
    [dayData, selectedDate, visibleIntradayCandles],
  );

  const cylinderMetrics = useMemo(
    () => computeCylindricalMetrics(cylinderSession, cylinderConfig),
    [cylinderSession, cylinderConfig],
  );

  const cylinderDiagnostics = useMemo(
    () =>
      computeCylindricalDiagnostics(
        cylinderSession,
        cylinderMetrics,
        cylinderConfig.volumeMultiplier,
        cylinderConfig.spreadMultiplier,
      ),
    [
      cylinderSession,
      cylinderMetrics,
      cylinderConfig.volumeMultiplier,
      cylinderConfig.spreadMultiplier,
    ],
  );

  const cylinderTransformedCandles = useMemo(
    () =>
      getTransformedCandles(
        cylinderSession,
        cylinderConfig.volumeMultiplier,
        cylinderConfig.spreadMultiplier,
      ).candles,
    [cylinderSession, cylinderConfig.volumeMultiplier, cylinderConfig.spreadMultiplier],
  );

  const inspectedSlot = selectedSlot ?? hoveredSlot;
  const inspectedCylinderCandle =
    inspectedSlot !== null ? cylinderTransformedCandles[inspectedSlot] ?? null : null;

  const isViewingLatestDay = Boolean(
    ytdData && selectedDate && selectedDate === ytdData.latestDate,
  );
  const latestTenMinDate =
    ytdData?.tenMinAvailableDates[ytdData.tenMinAvailableDates.length - 1] ?? '';

  const handleManualRefresh = () => {
    setNextUpdateSec(60);
    void fetchLiveNow();
    void fetchYtd(true);
    void fetchCatalog(true);
    void fetchShadowCatalog(true);
    if (selectedDate) void fetchDay(selectedDate, true);
  };

  const priceUp = (quote?.change ?? 0) >= 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#070a0f] text-slate-100">
      {/* Top Workstation Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 bg-[#0b0f17] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-base font-semibold tracking-tight text-white whitespace-nowrap">
              COMEX Gold Live Monitor
            </h1>
            <span className="font-mono-tabular text-xs font-medium text-amber-400 whitespace-nowrap">
              GC=F · COMEX
            </span>
          </div>

          {quote && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono-tabular">
              <span
                className={`text-base font-semibold transition-colors duration-300 ${
                  priceFlash === 'up'
                    ? 'text-emerald-300'
                    : priceFlash === 'down'
                      ? 'text-rose-300'
                      : 'text-white'
                }`}
              >
                ${quote.regularMarketPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className={priceUp ? 'text-emerald-400' : 'text-rose-400'}>
                {priceUp ? '+' : ''}
                {quote.change.toFixed(2)} ({priceUp ? '+' : ''}
                {quote.changePercent.toFixed(2)}%)
              </span>
              <span className="hidden sm:inline text-slate-400">
                H ${quote.dayHigh.toFixed(1)} · L ${quote.dayLow.toFixed(1)}
              </span>
              <span className="hidden md:inline text-slate-400">
                Vol {quote.dayVolume.toLocaleString()}
              </span>
              <span className="hidden sm:inline text-slate-500">
                ET {formatTimeFromUnix(quote.marketTime)}
              </span>
            </div>
          )}
        </div>

        {/* Right Controls: View Mode + Online Stream Controls */}
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#070a0f] p-0.5">
            <button
              type="button"
              onClick={() => setWorkspaceView('charts')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                workspaceView === 'charts'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>YTD &amp; 10m Charts</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView('cylinder')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                workspaceView === 'cylinder'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cylinder className="h-3.5 w-3.5" />
              <span>3D Volume Cylinder</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView('catalog')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                workspaceView === 'catalog'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>Таблица 3D фигур</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView('shadows')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                workspaceView === 'shadows'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Анализ теней</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setLiveEnabled((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              liveEnabled
                ? streamStatus === 'connected'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle online COMEX Gold price updates once per minute (60s)"
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="font-mono-tabular">
              {!liveEnabled
                ? '1m Updates Off'
                : streamStatus === 'connected'
                  ? `Live 1m · ${String(nextUpdateSec).padStart(2, '0')}s`
                  : 'Connecting'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleManualRefresh}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070a0f] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white transition-colors whitespace-nowrap shrink-0"
            aria-label="Refresh COMEX Gold data now"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${ytdLoading || dayLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </header>

      {/* Inline Error Banner if Upstream Fails */}
      {errorMessage && (
        <div className="flex items-center justify-between border-b border-rose-500/30 bg-rose-950/50 px-4 py-2 text-xs text-rose-200">
          <span>COMEX feed notice: {errorMessage}</span>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-100 hover:bg-rose-900/50"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary Workspace */}
      {workspaceView === 'charts' ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left YTD Trading-Day Ledger Sidebar */}
          {sidebarOpen && (
            <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-[#0a0e16]">
              <div className="border-b border-slate-800 px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    YTD Sessions ({ytdData?.yearStartDate ?? '2026-01-02'} →)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    aria-label="Collapse session sidebar"
                  >
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Month & Resolution Filters */}
                <div className="mt-2 flex items-center gap-2">
                  <select
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="flex-1 rounded-md border border-slate-800 bg-[#070a0f] px-2 py-1 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
                    aria-label="Filter trading days by month"
                  >
                    {MONTH_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setOnlyTenMinDays((v) => !v)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      onlyTenMinDays
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    10m Ready
                  </button>
                </div>
              </div>

              {/* Table Header */}
              <div className="grid grid-cols-12 border-b border-slate-800/80 px-3 py-1.5 text-[10px] font-medium text-slate-500">
                <span className="col-span-5">Date (ET)</span>
                <span className="col-span-4 text-right">Close</span>
                <span className="col-span-3 text-right">Intraday</span>
              </div>

              {/* Scrollable YTD Daily Rows */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40">
                {ytdLoading && filteredDailyLedger.length === 0 ? (
                  <div className="space-y-2 p-3">
                    {Array.from({ length: 10 }).map((_, idx) => (
                      <div key={idx} className="h-7 rounded bg-slate-800/40" />
                    ))}
                  </div>
                ) : filteredDailyLedger.length === 0 ? (
                  <div className="p-4 text-xs text-slate-400">
                    No COMEX trading days match this filter.
                  </div>
                ) : (
                  filteredDailyLedger.map((day) => {
                    const isSelected = day.date === selectedDate;
                    const isBull = day.close >= day.open;
                    const has10m = tenMinSet.has(day.date);

                    return (
                      <button
                        key={day.date}
                        type="button"
                        onClick={() => setSelectedDate(day.date)}
                        className={`grid w-full grid-cols-12 items-center px-3 py-2 text-left text-xs font-mono-tabular transition-colors ${
                          isSelected
                            ? 'bg-amber-500/15 text-white'
                            : 'text-slate-300 hover:bg-slate-800/50'
                        }`}
                      >
                        <span className={`col-span-5 ${isSelected ? 'text-amber-300 font-semibold' : ''}`}>
                          {day.date}
                        </span>
                        <span
                          className={`col-span-4 text-right ${
                            isBull ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          ${day.close.toFixed(1)}
                        </span>
                        <span
                          className={`col-span-3 text-right text-[11px] ${
                            has10m ? 'text-sky-300' : 'text-slate-500'
                          }`}
                        >
                          {has10m ? '10m' : '1h'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Quiet Footer Summary */}
              <div className="border-t border-slate-800 px-3 py-2 text-[11px] text-slate-400 flex items-center justify-between font-mono-tabular">
                <span>{ytdData?.dailyCandles.length ?? 0} YTD Days</span>
                <span>
                  {lastUpdatedAt ? `Updated ${new Date(lastUpdatedAt).toLocaleTimeString()}` : 'Syncing'}
                </span>
              </div>
            </aside>
          )}

          {/* Right Split Candlestick Charts */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Top Pane: YTD Daily Candlestick Chart (from Beginning of Year) */}
            <section className="flex h-[42%] min-h-[210px] flex-col border-b border-slate-800">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0b0f17] px-3 py-1.5">
                <div className="flex items-center gap-2 text-xs">
                  {!sidebarOpen && (
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(true)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                      aria-label="Expand session sidebar"
                    >
                      <PanelLeftOpen className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <span className="font-display font-semibold text-white">
                    YTD Daily Candlesticks
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="font-mono-tabular text-slate-400">
                    {ytdData?.yearStartDate ?? '2026-01-02'} → {ytdData?.latestDate ?? 'Present'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600 hidden md:inline">·</span>
                  <span className="hidden md:inline text-slate-400">
                    Click any daily bar to open its intraday chart · Scroll to zoom
                  </span>
                </div>

                {latestTenMinDate && selectedDate !== latestTenMinDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(latestTenMinDate)}
                    className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap"
                  >
                    Jump to Today ({latestTenMinDate})
                  </button>
                )}
              </div>

              <div className="min-h-0 flex-1">
                {ytdLoading && !ytdData ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    Loading COMEX Gold YTD daily candles...
                  </div>
                ) : (
                  <CandlestickCanvasChart
                    candles={ytdData?.dailyCandles ?? []}
                    mode="daily"
                    selectedDate={selectedDate}
                    livePrice={quote?.regularMarketPrice ?? null}
                    showVwap={false}
                    onSelectCandle={(c) => setSelectedDate(c.date)}
                  />
                )}
              </div>
            </section>

            {/* Bottom Pane: Selected Day 10-Minute Interval Candlestick Chart */}
            <section className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0b0f17] px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-display font-semibold text-white">
                    Daily Intraday Chart
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="font-mono-tabular font-semibold text-amber-300">
                    {selectedDate || 'Loading...'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="font-mono-tabular text-sky-300">
                    {dayData?.granularity === '1h'
                      ? '1-Hour Bars (Archive > 60d)'
                      : '10-Minute Intervals'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="font-mono-tabular text-slate-400">
                    {visibleIntradayCandles.length} Candles
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {/* Session Window Switch */}
                  <div className="flex items-center gap-0.5 rounded-md border border-slate-800 bg-[#070a0f] p-0.5">
                    <button
                      type="button"
                      onClick={() => setSessionFilter('all')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        sessionFilter === 'all'
                          ? 'bg-slate-800 text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Full 24h COMEX
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionFilter('ny-core')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        sessionFilter === 'ny-core'
                          ? 'bg-slate-800 text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      NY Core 08:20–13:30
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowVwap((v) => !v)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      showVwap
                        ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                        : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    VWAP
                  </button>
                </div>
              </div>

              {dayData?.granularity === '1h' && (
                <div className="flex shrink-0 items-center justify-between border-b border-amber-500/20 bg-amber-950/25 px-3 py-1 text-[11px] text-amber-200">
                  <span>
                    Yahoo Finance retains 5m/10m COMEX intraday ticks for the trailing 60 days ({dayData.tenMinMinDate} onward). Showing real 1-hour COMEX Gold candles for {dayData.date}.
                  </span>
                  {latestTenMinDate && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(latestTenMinDate)}
                      className="ml-3 shrink-0 font-medium text-amber-300 underline hover:text-amber-200"
                    >
                      View Latest 10m Day
                    </button>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1">
                {dayLoading && visibleIntradayCandles.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    Loading COMEX Gold {selectedDate} 10-minute candles...
                  </div>
                ) : (
                  <CandlestickCanvasChart
                    candles={visibleIntradayCandles}
                    mode="intraday"
                    livePrice={isViewingLatestDay ? quote?.regularMarketPrice ?? null : null}
                    showVwap={showVwap}
                    emptyMessage={`No intraday COMEX Gold bars recorded for ${selectedDate} (exchange holiday or weekend).`}
                  />
                )}
              </div>
            </section>
          </div>
        </div>
      ) : workspaceView === 'catalog' ? (
        <FigureCatalogTab
          catalog={catalogData}
          loading={catalogLoading}
          error={catalogError}
          selectedDate={selectedDate}
          onRetry={() => void fetchCatalog(true)}
          onOpenIn3D={(date) => {
            setSelectedDate(date);
            setWorkspaceView('cylinder');
          }}
        />
      ) : workspaceView === 'shadows' ? (
        <ShadowCatalogTab
          catalog={shadowCatalogData}
          loading={shadowCatalogLoading}
          error={shadowCatalogError}
          selectedDate={selectedDate}
          onRetry={() => void fetchShadowCatalog(true)}
          onOpenIn3D={(date) => {
            setSelectedDate(date);
            setWorkspaceView('cylinder');
          }}
        />
      ) : (
        /* Integrated 3D Cylindrical Volume View powered by live COMEX Gold data */
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <CylindricalChartViewport
            sessions={[cylinderSession]}
            activeSessionId={cylinderSession.id}
            config={cylinderConfig}
            unwrapTarget={unwrapTarget}
            radialVolumeEncoding={radialVolumeEncoding}
            showVolumeShell={showVolumeShell}
            showAnalysisVector={showAnalysisVector}
            viewMode="single"
            cameraPreset={cameraPreset}
            cameraPresetNonce={cameraPresetNonce}
            selectedMinute={selectedSlot}
            onSelectMinute={setSelectedSlot}
            onHoverMinute={setHoveredSlot}
          />

          {/* Top-Left 3D Cylinder Spec Overlay */}
          <div className="pointer-events-none fixed top-16 left-4 z-20 max-w-md">
            <div className="pointer-events-auto inline-block rounded-xl border border-slate-800 bg-[#0c111a]/94 px-3.5 py-2.5 shadow-xl">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono-tabular font-semibold text-amber-300">GC=F</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-200 font-medium">{selectedDate}</span>
                <span className="text-slate-600">·</span>
                <span className="font-mono-tabular text-sky-300">
                  {visibleIntradayCandles.length} × {dayData?.granularity ?? '10m'} Candles
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] font-mono-tabular text-slate-300">
                <span>
                  Start Y ${cylinderMetrics.startPrice.toFixed(2)} ({cylinderMetrics.yStart.toFixed(2)}u)
                </span>
                <span>
                  End Y ${cylinderMetrics.endPrice.toFixed(2)} ({cylinderMetrics.yEnd.toFixed(2)}u)
                </span>
                <span>
                  Vol {cylinderMetrics.effectiveTotalVolume.toLocaleString()} · R {cylinderMetrics.radius.toFixed(2)}u
                </span>
              </div>
            </div>

            {inspectedCylinderCandle && (
              <div className="pointer-events-auto mt-2 w-68 rounded-xl border border-slate-800 bg-[#0c111a]/95 px-3 py-2 shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-800 pb-1 text-xs font-mono-tabular">
                  <span className="font-semibold text-white">
                    {inspectedCylinderCandle.timeLabel} ET
                  </span>
                  {selectedSlot !== null && (
                    <button
                      type="button"
                      onClick={() => setSelectedSlot(null)}
                      className="text-slate-400 hover:text-white"
                      aria-label="Clear candle selection"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular">
                  <span className="text-slate-400">O ${inspectedCylinderCandle.open.toFixed(2)}</span>
                  <span className={inspectedCylinderCandle.isBullish ? 'text-emerald-400' : 'text-rose-400'}>
                    C ${inspectedCylinderCandle.close.toFixed(2)}
                  </span>
                  <span className="text-slate-400">H ${inspectedCylinderCandle.high.toFixed(2)}</span>
                  <span className="text-slate-400">L ${inspectedCylinderCandle.low.toFixed(2)}</span>
                  <span className="col-span-2 text-amber-300">
                    Vol {inspectedCylinderCandle.volume.toLocaleString()}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Top-Right Math Guide Trigger */}
          <div className="fixed top-16 right-4 z-20">
            <button
              type="button"
              onClick={() => setMathModalOpen(true)}
              className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0c111a]/95 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-700 hover:text-white transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5 text-amber-400" />
              <span>Geometry &amp; Math</span>
            </button>
          </div>

          <ControlDock
            sessions={[cylinderSession]}
            activeSessionId={cylinderSession.id}
            onSelectSession={() => {}}
            config={cylinderConfig}
            diagnostics={cylinderDiagnostics}
            showAnalysisVector={showAnalysisVector}
            onToggleAnalysisVector={() => setShowAnalysisVector((v) => !v)}
            onChangeHeightBasis={(basis: VolumeHeightBasis) =>
              setCylinderConfig((prev) => ({ ...prev, heightBasis: basis }))
            }
            onChangeVolumeMultiplier={(val) =>
              setCylinderConfig((prev) => ({ ...prev, volumeMultiplier: val }))
            }
            onChangeSpreadMultiplier={(val) =>
              setCylinderConfig((prev) => ({ ...prev, spreadMultiplier: val }))
            }
            unwrapTarget={unwrapTarget}
            onChangeUnwrap={setUnwrapTarget}
            radialVolumeEncoding={radialVolumeEncoding}
            onToggleRadialVolume={() => setRadialVolumeEncoding((v) => !v)}
            showVolumeShell={showVolumeShell}
            onToggleVolumeShell={() => setShowVolumeShell((v) => !v)}
            cameraPreset={cameraPreset}
            onSelectCameraPreset={(preset) => {
              setCameraPreset(preset);
              setCameraPresetNonce((n) => n + 1);
            }}
            viewMode="single"
            onReset={() => {
              setCylinderConfig(DEFAULT_CYLINDER_CONFIG);
              setUnwrapTarget(0);
              setRadialVolumeEncoding(true);
              setShowVolumeShell(true);
              setShowAnalysisVector(true);
              setSelectedSlot(null);
              setCameraPreset('isometric');
              setCameraPresetNonce((n) => n + 1);
            }}
            collapsed={dockCollapsed}
            onToggleCollapsed={() => setDockCollapsed((c) => !c)}
          />

          <MathGuideModal
            open={mathModalOpen}
            onClose={() => setMathModalOpen(false)}
            session={cylinderSession}
            metrics={cylinderMetrics}
            config={cylinderConfig}
          />
        </div>
      )}
    </div>
  );
}
