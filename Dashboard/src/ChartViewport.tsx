import { useCallback, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { chartWindow, type ChartRange } from './traffic.ts';

export function useChartViewport(bounds: ChartRange, minimum: number, defaultDuration?: number, wheelZoom = true) {
  const [view, setView] = useState<{ duration: number; end?: number } | undefined>(() =>
    defaultDuration === undefined ? undefined : { duration: defaultDuration });
  const plot = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; end: number; duration: number }>(undefined);
  const available = bounds.end - bounds.start;
  const windowFor = (current: typeof view) => chartWindow(bounds, current?.duration ?? available, minimum, current?.end);
  const viewFor = (duration: number, position: number, anchor = 1) => {
    const next = chartWindow(bounds, duration, minimum, position, anchor);
    const width = next.end - next.start;
    return width === available ? undefined : { duration: width, end: next.end === bounds.end ? undefined : next.end };
  };
  const range = windowFor(view);
  const duration = range.end - range.start;
  const canZoomIn = duration > minimum;
  const canPan = duration < available;
  const defaultRange = chartWindow(bounds, defaultDuration ?? available, minimum);

  const reset = useCallback(() => {
    drag.current = undefined;
    setView(defaultDuration === undefined ? undefined : { duration: defaultDuration });
  }, [defaultDuration]);

  function zoom(factor: number, anchor?: number) {
    setView((current) => {
      const { start, end } = windowFor(current);
      const width = end - start;
      const target = factor < 1 ? Math.floor(width * factor) : Math.ceil(width * factor);
      const at = anchor ?? (end === bounds.end ? 1 : 0.5);
      return viewFor(target, start + width * at, at);
    });
  }

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const rect = plot.current?.getBoundingClientRect();
    if (!rect?.width || event.ctrlKey) return;
    event.preventDefault();
    if (!event.deltaY || drag.current || (event.deltaY < 0 ? !canZoomIn : !canPan)) return;
    const anchor = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
    zoom(Math.exp(Math.max(-1, Math.min(1, delta / 350))), anchor);
  });

  useEffect(() => {
    const element = plot.current;
    if (!wheelZoom || !element) return;
    const onPlotWheel = (event: WheelEvent) => onWheel(event);
    element.addEventListener('wheel', onPlotWheel, { passive: false });
    return () => element.removeEventListener('wheel', onPlotWheel);
  }, [wheelZoom]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!canPan || !event.isPrimary || event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, end: range.end, duration };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    const width = event.currentTarget.getBoundingClientRect().width;
    if (width) setView(viewFor(active.duration, active.end - (event.clientX - active.x) * active.duration / width));
  }

  function onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = undefined;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!canPan || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    setView((current) => {
      const { start, end } = windowFor(current);
      const width = end - start;
      return viewFor(width, end + direction * Math.max(1, Math.round(width / 4)));
    });
  }

  return {
    range, duration, canZoomIn, canPan, canReset: range.start !== defaultRange.start || range.end !== defaultRange.end, reset, zoom,
    plotProps: {
      ref: plot, tabIndex: 0, onPointerDown, onPointerMove, onLostPointerCapture, onKeyDown,
      className: `touch-pan-y select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 ${canPan ? 'cursor-grab active:cursor-grabbing' : ''}`,
    },
  };
}

type ZoomControlsProps = Pick<ReturnType<typeof useChartViewport>, 'canPan' | 'canZoomIn' | 'canReset' | 'zoom' | 'reset'>;

export function ChartZoomControls({ canPan, canZoomIn, canReset, zoom, reset }: ZoomControlsProps) {
  const iconButton = 'grid size-11 cursor-pointer place-items-center focus-visible:outline-2 focus-visible:outline-blue-700 enabled:hover:bg-slate-100 disabled:cursor-default disabled:text-slate-500';
  return (
    <div role="group" aria-label="Chart zoom" className="flex shrink-0 text-slate-800">
      {([['out', 2, canPan], ['in', 0.5, canZoomIn]] as const).map(([direction, factor, enabled]) => (
        <button key={direction} type="button" className={iconButton} aria-label={`Zoom ${direction}`}
          title={`Zoom ${direction}`} disabled={!enabled} onClick={() => zoom(factor)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d={`m16 16 4.5 4.5 M8 10.5h5${direction === 'in' ? ' M10.5 8v5' : ''}`} />
          </svg>
        </button>
      ))}
      <button type="button" className={iconButton} aria-label="Reset chart view"
        title="Return to the latest view" disabled={!canReset} onClick={reset}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 4v5h5 M4.7 9a7.5 7.5 0 1 1 .2 6.5" />
        </svg>
      </button>
    </div>
  );
}
