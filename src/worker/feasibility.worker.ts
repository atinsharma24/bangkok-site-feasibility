/// <reference lib="webworker" />

import type { WorkerRequest } from '../contracts/worker';
import { computeFeasibility } from './computeFeasibility';

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  self.postMessage(computeFeasibility(event.data));
});
