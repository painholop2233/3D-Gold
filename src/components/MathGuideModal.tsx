import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { CylindricalMappingConfig, CylindricalMetrics, HourlySession } from '../math/cylindricalChartMath';

interface MathGuideModalProps {
  open: boolean;
  onClose: () => void;
  session: HourlySession;
  metrics: CylindricalMetrics;
  config: CylindricalMappingConfig;
}

export const MathGuideModal: React.FC<MathGuideModalProps> = ({
  open,
  onClose,
  session,
  metrics,
  config,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const volMillions = (metrics.effectiveTotalVolume / 1_000_000).toFixed(2);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="math-guide-title"
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-slate-800 bg-[#0c111a] p-6 text-slate-200 shadow-2xl max-h-[86vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div>
            <h2 id="math-guide-title" className="font-display text-lg font-semibold text-white">
              Cylindrical Coordinate &amp; Volume Mapping
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              How 60 minute candles form a volume-calibrated 3D cylinder ({session.ticker} · {session.timeRange})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-800/70 hover:text-white transition-colors"
            aria-label="Close mathematical guide"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed text-slate-300">
          <div>
            <h3 className="font-display text-sm font-semibold text-amber-400">
              1. Angular Coordinate (60-Minute Chronometer)
            </h3>
            <p className="mt-1 text-slate-300">
              Each 1-minute candle <span className="font-mono-tabular text-slate-100">m ∈ &#123;0, …, 59&#125;</span> is
              mapped around the vertical Y-axis over one full revolution (<span className="font-mono-tabular">6°</span> per minute):
            </p>
            <div className="mt-2 rounded-lg border border-slate-800 bg-[#070a0f] px-3.5 py-2.5 font-mono-tabular text-xs text-slate-200">
              θ(m) = (2π · m) / 60 &nbsp;&nbsp;|&nbsp;&nbsp; x(m) = R · sin(θ − π) &nbsp;&nbsp;|&nbsp;&nbsp; z(m) = R · cos(θ − π)
            </div>
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-sky-400">
              2. Y-Axis Coordinates (Start &amp; End Prices in 60m Range)
            </h3>
            <p className="mt-1 text-slate-300">
              Every price <span className="font-mono-tabular text-slate-100">P</span> maps linearly onto the vertical Y-axis within the
              60-minute range <span className="font-mono-tabular">[P_min, P_max]</span>. The start price{' '}
              <span className="font-mono-tabular text-amber-300">P_start = ${metrics.startPrice.toFixed(2)}</span> sits at{' '}
              <span className="font-mono-tabular text-amber-300">y = {metrics.yStart.toFixed(2)}</span> and the end price{' '}
              <span className="font-mono-tabular text-sky-300">P_end = ${metrics.endPrice.toFixed(2)}</span> sits at{' '}
              <span className="font-mono-tabular text-sky-300">y = {metrics.yEnd.toFixed(2)}</span>.
            </p>
            <div className="mt-2 rounded-lg border border-slate-800 bg-[#070a0f] px-3.5 py-2.5 font-mono-tabular text-xs text-slate-200">
              y(P) = y_base + ((P − P_min) / (P_max − P_min)) · H_env &nbsp;&nbsp;|&nbsp;&nbsp; H_drum ={' '}
              {config.heightBasis === 'start-end' ? '|y_end − y_start|' : 'y_max − y_min'} = {metrics.drumHeight.toFixed(2)}u
            </div>
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-emerald-400">
              3. Cylinder Volume Proportional to Hourly Trading Volume
            </h3>
            <p className="mt-1 text-slate-300">
              For a cylinder of height <span className="font-mono-tabular">H = {metrics.drumHeight.toFixed(2)}</span> and
              radius <span className="font-mono-tabular">R</span>, its geometric volume is{' '}
              <span className="font-mono-tabular text-white">V = π · R² · H</span>. Setting{' '}
              <span className="font-mono-tabular">V = k_V · Vol_hour</span> solves directly for the cylinder radius:
            </p>
            <div className="mt-2 rounded-lg border border-slate-800 bg-[#070a0f] px-3.5 py-2.5 font-mono-tabular text-xs text-slate-200">
              R = √( (k_V · Vol_hour) / (π · H) ) = √( ({config.volumeScalePerMillion.toFixed(1)} · {volMillions}M) / (π ·{' '}
              {metrics.drumHeight.toFixed(2)}) ) = {metrics.radius.toFixed(2)}u
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Insight: High hourly volume with a narrow start-to-end move produces a wide, dense drum (high liquidity density:{' '}
              <span className="font-mono-tabular text-slate-200">
                {(metrics.liquidityDensity / 1_000_000).toFixed(2)}M shares/$
              </span>
              ), while low volume over a large price swing produces a tall, slender cylinder.
            </p>
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-violet-400">
              4. Analyzing the 3D Cylinder for Next-Day Price Movement
            </h3>
            <ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-slate-300">
              <li>
                <span className="font-medium text-white">Aspect Ratio (2R / H) — Compression vs. Exhaustion:</span>{' '}
                A wide, flat drum (<span className="font-mono-tabular">2R/H &gt; 1.8</span>) indicates heavy volume absorbed inside a tight start-to-end range, signaling directional energy coiled for next-day expansion. A tall, slender spindle (<span className="font-mono-tabular">2R/H &lt; 0.75</span>) shows price stretching on thin liquidity, raising mean-reversion risk.
              </li>
              <li>
                <span className="font-medium text-white">3D Volume Centroid vs. End Y:</span>{' '}
                The violet centroid sphere inside the cylinder marks the volume-weighted center of mass across <span className="font-mono-tabular">(x, y, z)</span>. When <span className="font-mono-tabular">y_end</span> settles above the centroid and VWAP near the upper cap (<span className="font-mono-tabular">CLV &gt; +0.3</span>), buyers hold net profit into the close, favoring bullish follow-through.
              </li>
              <li>
                <span className="font-medium text-white">Final-Quarter Sector (θ ∈ [270°, 360°)) &amp; Pitch α:</span>{' '}
                Strong volume concentration and positive helix pitch <span className="font-mono-tabular">α = atan(Δy / 2πR)</span> in the closing quadrant of the cylinder measure whether institutional flow accelerated into the settlement or faded back toward <span className="font-mono-tabular">y_start</span>.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
