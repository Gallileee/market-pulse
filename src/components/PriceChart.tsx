import { useEffect, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { History } from '../api';
import { axisStep, type Formatters, type Trend } from '../format';
import type { Theme } from '../hooks';

interface Props {
  history: History;
  theme: Theme;
  fmt: Formatters;
  intraday: boolean;
  /** What the change is measured over, like "over 7 days". */
  period: string;
  /** Said instead of the change in percent, when money came in or went out along the line. */
  change?: { text: string; tone: Trend; after: string };
  label?: string;
  /** Said instead of the change, when that would mislead. */
  note?: string;
  markers?: { time: number; text: string }[];
  formatTime?: (unixSeconds: number) => string;
}

interface Hover {
  time: number;
  price: number;
}

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function PriceChart({
  history,
  theme,
  fmt,
  intraday,
  period,
  change: ownChange,
  label = 'Price chart',
  note,
  markers,
  formatTime = (t) => fmt.date(t, intraday),
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const area = useRef<ISeriesApi<'Area'> | null>(null);
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  const first = history.prices[0]?.value;
  const last = history.prices[history.prices.length - 1]?.value;
  const tone = note || ownChange ? 'accent' : last >= first ? 'up' : 'down';
  const hasVolume = history.volumes.length > 0;

  // Create the chart once; the effects below only update it.
  useEffect(() => {
    const c = createChart(host.current!, {
      autoSize: true,
      handleScroll: false,
      handleScale: false,
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { labelVisible: false, style: LineStyle.Dashed },
        horzLine: { style: LineStyle.Dashed },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
    });
    area.current = c.addAreaSeries({ lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
    volume.current = c.addHistogramSeries({
      priceScaleId: '',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volume.current.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    c.subscribeCrosshairMove((param) => {
      const point = param.seriesData.get(area.current!) as { value?: number } | undefined;
      if (!param.time || point?.value == null) setHover(null);
      else setHover({ time: param.time as number, price: point.value });
    });

    // The bars keep their width when the page gets narrower, which would push the newest out of sight.
    c.timeScale().subscribeSizeChange(() => c.timeScale().fitContent());

    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
    };
  }, []);

  // Colours come from the CSS tokens so the chart follows the theme.
  useEffect(() => {
    chart.current?.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: cssVar('--surface') },
        textColor: cssVar('--text-muted'),
        fontFamily: cssVar('--font-sans'),
        fontSize: 11,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: cssVar('--grid') } },
      crosshair: {
        vertLine: { color: cssVar('--text-faint') },
        horzLine: { color: cssVar('--text-faint'), labelBackgroundColor: cssVar('--text') },
      },
      localization: { locale: 'en-GB', priceFormatter: (v: number) => fmt.axis(v) },
      timeScale: { timeVisible: intraday, secondsVisible: false },
    });
    area.current?.applyOptions({
      lineColor: cssVar(`--${tone}`),
      topColor: cssVar(tone === 'accent' ? '--accent-soft' : `--${tone}-fill`),
      bottomColor: 'rgba(0,0,0,0)',
      crosshairMarkerBackgroundColor: cssVar(`--${tone}`),
    });
    volume.current?.applyOptions({ color: cssVar('--volume') });
  }, [theme, tone, fmt, intraday]);

  useEffect(() => {
    const minMove = axisStep(Math.max(...history.prices.map((p) => p.value)));
    area.current?.applyOptions({ priceFormat: { type: 'price', minMove, precision: Math.round(-Math.log10(minMove)) } });
    area.current?.setData(history.prices.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    volume.current?.setData(history.volumes.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    area.current?.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: hasVolume ? 0.24 : 0.04 } });
    chart.current?.timeScale().fitContent();
  }, [history, hasVolume]);

  useEffect(() => {
    area.current?.setMarkers(
      (markers ?? [])
        .toSorted((a, b) => a.time - b.time)
        .map((m) => ({ time: m.time as UTCTimestamp, text: m.text, position: 'aboveBar', shape: 'circle', color: cssVar('--text-muted') })),
    );
  }, [markers, history, theme]);

  const change = first ? ((last - first) / first) * 100 : null;

  return (
    <div className="chart">
      <div className="chart-legend" aria-live="polite">
        {hover ? (
          <>
            <strong className="num">{fmt.price(hover.price)}</strong>
            <span className="muted">{formatTime(hover.time)}</span>
          </>
        ) : note ? (
          <span className="muted">{note}</span>
        ) : (
          <>
            <span className={`pill ${ownChange?.tone ?? tone}`}>{ownChange?.text ?? fmt.pct(change)}</span>
            <span className="muted">{ownChange?.after ?? period}</span>
          </>
        )}
      </div>
      <div ref={host} className="chart-canvas" role="img" aria-label={note ? `${label}. ${note}` : `${label}, ${ownChange ? `${ownChange.text} ${ownChange.after}` : `${fmt.pct(change)} ${period}`}`} />
    </div>
  );
}
