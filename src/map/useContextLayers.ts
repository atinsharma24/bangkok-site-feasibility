import { useEffect, useState } from 'react';
import { fetchContext, parseBuildings, parseRoads, type BuildingContext, type ContextState, type RoadContext } from './context';

export function useContextLayers() {
  const [buildings, setBuildings] = useState<ContextState<BuildingContext>>({ status: 'loading' });
  const [roads, setRoads] = useState<ContextState<RoadContext>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const fail = (error: unknown) => ({
      status: 'error' as const,
      message: error instanceof Error ? error.message : 'Local context could not be loaded.',
    });
    void fetchContext('building', parseBuildings, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setBuildings({ status: 'ready', data }); },
      (error) => { if (!controller.signal.aborted) setBuildings(fail(error)); },
    );
    void fetchContext('segment', parseRoads, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setRoads({ status: 'ready', data }); },
      (error) => { if (!controller.signal.aborted) setRoads(fail(error)); },
    );
    return () => controller.abort();
  }, [attempt]);

  return {
    buildings, roads,
    retry() {
      setBuildings({ status: 'loading' });
      setRoads({ status: 'loading' });
      setAttempt((count) => count + 1);
    },
  };
}
