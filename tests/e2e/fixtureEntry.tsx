import { createRoot } from 'react-dom/client';
import { App } from '../../src/ui/App';
import { browserWorkerTransport, type FeasibilityWorkerFactory } from '../../src/ui/feasibilityClient';

const workerFactory: FeasibilityWorkerFactory = () => {
  const worker = new Worker(new URL('./fixture.worker.ts', import.meta.url), { type: 'module' });
  const transport = browserWorkerTransport(worker);
  return {
    ...transport,
    send(request) {
      const road = request.site.frontageRoad.rowWidthM;
      window.dispatchEvent(new CustomEvent('fixture:request', {
        detail: { revision: request.revision, width: road.state === 'known' ? road.value.min : null },
      }));
      transport.send(request);
    },
  };
};

createRoot(document.getElementById('root')!).render(
  <App workerFactory={workerFactory} fixtureLabel="TEST FIXTURE · Synthetic worker output · No real feasibility assessment" />,
);
