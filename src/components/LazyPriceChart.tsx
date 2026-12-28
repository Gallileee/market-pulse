import { useEffect, useState, type ComponentProps, type ComponentType } from 'react';
import type { PriceChart as Chart } from './PriceChart';

type Props = ComponentProps<typeof Chart>;

let loaded: ComponentType<Props> | undefined;

// The chart library is over a third of the code, and a chart waits for its prices anyway. So the page
// comes first, and the library downloads at the same time as the prices.
const loading = import('./PriceChart').then(
  (m) => (loaded = m.PriceChart),
  // No connection, or a new version of the site was published in the meantime.
  () => (loaded = NoChart),
);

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

/** Not React's lazy and Suspense: those hold a chart back for up to 300 ms, even when its code is here already. */
export function PriceChart(props: Props) {
  const [Loaded, setLoaded] = useState(() => loaded);
  useEffect(() => {
    if (!Loaded) void loading.then((component) => setLoaded(() => component));
  }, [Loaded]);
  return Loaded ? <Loaded {...props} /> : <div className="chart-placeholder skeleton" aria-label="Loading chart" />;
}
