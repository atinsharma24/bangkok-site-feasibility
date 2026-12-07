import { useEffect, useRef, useState } from 'react';
import type { SiteInput, WorkerResponse } from '../contracts';
import { createFeasibilityClient, type FeasibilityClient, type FeasibilityWorkerFactory } from './feasibilityClient';

type Delivery = { kind: 'pending' } | { kind: 'unavailable' } | { kind: 'idle' }
  | { kind: 'response'; response: WorkerResponse } | { kind: 'failed'; message: string };

export function useFeasibility(
  factory: FeasibilityWorkerFactory | undefined,
  site: SiteInput | null,
  revision: number,
  attempt: number,
): Delivery {
  const client = useRef<FeasibilityClient | null>(null);
  const [state, setState] = useState<{
    factory: FeasibilityWorkerFactory;
    attempt: number;
    response?: WorkerResponse;
    failure?: string;
  }>();

  useEffect(() => {
    if (!factory) return;
    let transport;
    try {
      transport = factory();
      const connected = createFeasibilityClient(
        transport,
        (response) => setState({ factory, attempt, response }),
        (failure) => setState({ factory, attempt, failure }),
      );
      client.current = connected;
      return () => {
        client.current = null;
        connected.dispose();
      };
    } catch (error) {
      transport?.dispose();
      setState({ factory, attempt, failure: error instanceof Error ? error.message : 'The worker could not start.' });
    }
  }, [factory, attempt]);

  useEffect(() => {
    if (site) client.current?.submit({ type: 'compute', revision, site });
    else client.current?.invalidate(revision);
  }, [site, revision, factory, attempt]);

  if (!site) return { kind: 'idle' };
  if (!factory) return { kind: 'unavailable' };
  if (state?.factory === factory && state.attempt === attempt) {
    if (state.failure !== undefined) return { kind: 'failed', message: state.failure };
    if (state.response?.revision === revision) return { kind: 'response', response: state.response };
  }
  return { kind: 'pending' };
}
