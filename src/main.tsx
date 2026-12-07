import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { browserWorkerTransport } from './ui/feasibilityClient';
import { BANGKOK_PROJECTION } from './geometry/projection';
const workerFactory = () => browserWorkerTransport(new Worker(new URL('./worker/feasibility.worker.ts', import.meta.url), { type: 'module' }));
createRoot(document.getElementById('root')!).render(<React.StrictMode><App workerFactory={workerFactory} projection={BANGKOK_PROJECTION} /></React.StrictMode>);
