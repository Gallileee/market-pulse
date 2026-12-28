import { lazy, Suspense, type ComponentProps } from 'react';
import type { PriceChart as Chart } from './PriceChart';

// The chart library is over a third of the code, and a chart waits for its prices anyway. So the page
// comes first, and the library downloads at the same time as the prices.
const loading = import('./PriceChart').then(
  (m) => ({ default: m.PriceChart }),
  // No connection, or a new version of the site was published in the meantime.
  () => ({ default: NoChart }),
);
const LoadedChart = lazy(() => loading);

function NoChart() {
  return (
    <div className="chart-placeholder">
      <p>The chart could not be loaded. Reload the page to try again.</p>
      <button className="btn" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  );
}

export function PriceChart(props: ComponentProps<typeof Chart>) {
  return (
    <Suspense fallback={<div className="chart-placeholder skeleton" aria-label="Loading chart" />}>
      <LoadedChart {...props} />
    </Suspense>
  );
}
