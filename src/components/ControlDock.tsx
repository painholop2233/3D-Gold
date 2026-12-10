import React, { useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import {
  CylindricalForecastDiagnostics,
  CylindricalMappingConfig,
  HourlySession,
  VolumeHeightBasis,
} from '../math/cylindricalChartMath';
import { CameraPreset, ViewMode } from '../three/CylindricalChartViewport';

type DockTab = 'geometry' | 'signals' | 'volume' | 'camera';

interface ControlDockProps {
  sessions: HourlySession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  config: CylindricalMappingConfig;
  diagnostics?: CylindricalForecastDiagnostics;
  showAnalysisVector?: boolean;
  onToggleAnalysisVector?: () => void;
  onChangeHeightBasis: (basis: VolumeHeightBasis) => void;
  onChangeVolumeMultiplier: (val: number) => void;
  onChangeSpreadMultiplier: (val: number) => void;
  unwrapTarget: number;
  onChangeUnwrap: (val: number) => void;
  radialVolumeEncoding: boolean;
  onToggleRadialVolume: () => void;
  showVolumeShell: boolean;
  onToggleVolumeShell: () => void;
  cameraPreset: CameraPreset;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  viewMode: ViewMode;
  onReset: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export const ControlDock: React.FC<ControlDockProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  config,
  diagnostics,
  showAnalysisVector = true,
  onToggleAnalysisVector,
  onChangeHeightBasis,
  onChangeVolumeMultiplier,
  onChangeSpreadMultiplier,
  unwrapTarget,
  onChangeUnwrap,
  radialVolumeEncoding,
  onToggleRadialVolume,
  showVolumeShell,
  onToggleVolumeShell,
  cameraPreset,
  onSelectCameraPreset,
  viewMode,
  onReset,
  collapsed,
  onToggleCollapsed,
}) => {
  const [activeTab, setActiveTab] = useState<DockTab>('signals');

  return (
    <div
      className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[94vw] max-w-[880px] transition-transform duration-300 ease-out ${
        collapsed ? 'translate-y-[calc(100%-30px)]' : 'translate-y-0'
      }`}
    >
      {/* Attached Collapse / Expand Handle */}
      <div className="flex justify-center">
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="flex items-center gap-1.5 rounded-t-lg border border-b-0 border-slate-800 bg-[#0c111a] px-3.5 py-1 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap"
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>{collapsed ? 'Show Controls (H)' : 'Hide Controls (H)'}</span>
        </button>
      </div>

      {/* Main Dock Container (Solid Obsidian, Zero Backdrop-Blur Over WebGL) */}
      <div className="rounded-xl border border-slate-800 bg-[#0c111a]/96 px-4 py-3 shadow-2xl">
        {/* Top Row: Segmented Tabs + Quick Reset */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[#070a0f] p-1 border border-slate-800/80">
            {(
              [
                { id: 'signals', label: 'Next-Day Signals' },
                { id: 'geometry', label: 'Session & Geometry' },
                { id: 'volume', label: 'Volume & Spread Lab' },
                { id: 'camera', label: 'Camera Angles' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#070a0f] px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        {/* Active Tab Body */}
        {activeTab === 'geometry' && (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
            {/* Session Selector */}
            <div className="md:col-span-5">
              <div className="text-[11px] font-medium text-slate-400 mb-1.5">
                60-Minute Trading Session
              </div>
              <div
                className={`grid gap-1 rounded-lg bg-[#070a0f] p-1 border border-slate-800/80 ${
                  sessions.length <= 1
                    ? 'grid-cols-1'
                    : sessions.length === 2
                      ? 'grid-cols-2'
                      : sessions.length === 3
                        ? 'grid-cols-3'
                        : 'grid-cols-4'
                }`}
              >
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectSession(s.id)}
                    className={`rounded-md px-2 py-1.5 text-center transition-colors ${
                      s.id === activeSessionId
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <div className="font-mono-tabular text-xs font-semibold leading-tight">
                      {s.ticker}
                    </div>
                    <div className="font-mono-tabular text-[10px] text-slate-400 leading-tight truncate">
                      {s.timeRange.slice(0, 10)}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Y-Axis Height Basis */}
            <div className="md:col-span-4">
              <div className="text-[11px] font-medium text-slate-400 mb-1.5">
                Cylinder Height Basis (H)
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#070a0f] p-1 border border-slate-800/80">
                <button
                  type="button"
                  onClick={() => onChangeHeightBasis('start-end')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    config.heightBasis === 'start-end'
                      ? 'bg-slate-800 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Start → End Span
                </button>
                <button
                  type="button"
                  onClick={() => onChangeHeightBasis('full-range')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    config.heightBasis === 'full-range'
                      ? 'bg-slate-800 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  60m High–Low
                </button>
              </div>
            </div>

            {/* Unwrap Slider (3D Cylinder <-> 2D Chart) */}
            <div className="md:col-span-3">
              <div className="flex items-center justify-between text-[11px] font-medium mb-1.5">
                <span className="text-slate-400">
                  {viewMode === 'compare' ? 'Unwrap (Single View)' : 'Unwrap 3D ↔ 2D'}
                </span>
                <span className="font-mono-tabular text-amber-300">
                  {Math.round(unwrapTarget * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={viewMode === 'compare'}
                value={unwrapTarget}
                onChange={(e) => onChangeUnwrap(parseFloat(e.target.value))}
                className="chrono-slider w-full disabled:opacity-40"
                aria-label="Unwrap 3D cylinder into flat 2D minute candle chart"
              />
            </div>
          </div>
        )}

        {activeTab === 'signals' && diagnostics && (
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`font-semibold ${
                    diagnostics.biasTone === 'bull'
                      ? 'text-emerald-400'
                      : diagnostics.biasTone === 'bear'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                  }`}
                >
                  {diagnostics.biasLabel}
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300">{diagnostics.rationale}</span>
              </div>

              {onToggleAnalysisVector && (
                <button
                  type="button"
                  onClick={onToggleAnalysisVector}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    showAnalysisVector
                      ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                      : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {showAnalysisVector ? '3D Centroid & Pitch: On' : '3D Centroid & Pitch: Off'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-[11px] font-mono-tabular border-t border-slate-800/80 pt-2">
              <div>
                <div className="text-slate-400">Aspect (2R / H)</div>
                <div className="text-white font-semibold">{diagnostics.aspectRatio.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-slate-400">Close in Range (CLV)</div>
                <div
                  className={
                    diagnostics.closeLocationValue >= 0
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {diagnostics.closeLocationValue >= 0 ? '+' : ''}
                  {diagnostics.closeLocationValue.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-slate-400">End vs VWAP</div>
                <div
                  className={
                    diagnostics.closeVsVwapPct >= 0
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {diagnostics.closeVsVwapPct >= 0 ? '+' : ''}
                  {diagnostics.closeVsVwapPct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-slate-400">Final 25% Vol Share</div>
                <div className="text-amber-300 font-semibold">
                  {diagnostics.lateQuarterVolumeSharePct.toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-slate-400">Helix Pitch (α)</div>
                <div className="text-sky-300 font-semibold">
                  {diagnostics.helixPitchDeg >= 0 ? '+' : ''}
                  {diagnostics.helixPitchDeg.toFixed(1)}°
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'volume' && (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
            <div className="md:col-span-4">
              <div className="flex items-center justify-between text-[11px] font-medium mb-1.5">
                <span className="text-slate-400">Hourly Volume Multiplier</span>
                <span className="font-mono-tabular text-emerald-300">
                  {config.volumeMultiplier.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.4}
                step={0.05}
                value={config.volumeMultiplier}
                onChange={(e) => onChangeVolumeMultiplier(parseFloat(e.target.value))}
                className="chrono-slider w-full"
                aria-label="Adjust hourly trading volume multiplier"
              />
            </div>

            <div className="md:col-span-4">
              <div className="flex items-center justify-between text-[11px] font-medium mb-1.5">
                <span className="text-slate-400">Price Spread Multiplier</span>
                <span className="font-mono-tabular text-sky-300">
                  {config.spreadMultiplier.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.8}
                step={0.05}
                value={config.spreadMultiplier}
                onChange={(e) => onChangeSpreadMultiplier(parseFloat(e.target.value))}
                className="chrono-slider w-full"
                aria-label="Adjust 60-minute price spread multiplier"
              />
            </div>

            <div className="md:col-span-4 flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleVolumeShell}
                className={`flex-1 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  showVolumeShell
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
                }`}
              >
                Volume Shell
              </button>
              <button
                type="button"
                onClick={onToggleRadialVolume}
                className={`flex-1 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  radialVolumeEncoding
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-[#070a0f] text-slate-400 hover:text-slate-200'
                }`}
              >
                Candle Depth
              </button>
            </div>
          </div>
        )}

        {activeTab === 'camera' && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'isometric', label: 'Isometric 3D' },
                  { id: 'front', label: 'Front Price Axis' },
                  { id: 'top', label: 'Top 60m Dial' },
                  { id: 'seam', label: '00m / 59m Seam' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={viewMode === 'compare'}
                  onClick={() => onSelectCameraPreset(preset.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
                    cameraPreset === preset.id
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-slate-800 bg-[#070a0f] text-slate-300 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-400">
              Drag to orbit · Scroll to zoom · Click any candle to inspect
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
