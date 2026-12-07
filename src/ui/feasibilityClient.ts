import { isCurrentResponse, type WorkerRequest, type WorkerResponse } from '../contracts';

export type Unsubscribe = () => void;

/** One transport per mounted App. Factories create a fresh transport on retry. */
export interface FeasibilityTransport {
  send(request: WorkerRequest): void;
  listen(onResponse: (response: WorkerResponse) => void, onFailure: (message: string) => void): Unsubscribe;
  dispose(): void;
}

export type FeasibilityWorkerFactory = () => FeasibilityTransport;

/** Use with a statically analyzable Worker constructor at the production entry. */
export function browserWorkerTransport(worker: Worker): FeasibilityTransport {
  return {
    send: (request) => worker.postMessage(request),
    listen(onResponse, onFailure) {
      const receive = (event: MessageEvent<WorkerResponse>) => {
        const response = event.data;
        if (response && Number.isInteger(response.revision)
          && (response.type === 'result' || response.type === 'invalid-input' || response.type === 'error')) {
          onResponse(response);
        } else {
          onFailure('The feasibility worker returned an unreadable response.');
        }
      };
      const error = (event: ErrorEvent) => onFailure(event.message || 'The feasibility worker stopped unexpectedly.');
      const messageError = () => onFailure('The feasibility worker sent a message this browser could not read.');
      worker.addEventListener('message', receive);
      worker.addEventListener('error', error);
      worker.addEventListener('messageerror', messageError);
      return () => {
        worker.removeEventListener('message', receive);
        worker.removeEventListener('error', error);
        worker.removeEventListener('messageerror', messageError);
      };
    },
    dispose: () => worker.terminate(),
  };
}

export interface FeasibilityClient {
  submit(request: WorkerRequest): void;
  invalidate(revision: number): void;
  dispose(): void;
}

export const FEASIBILITY_TIMEOUT_MS = 20_000;

export function createFeasibilityClient(
  transport: FeasibilityTransport,
  onResponse: (response: WorkerResponse) => void,
  onFailure: (message: string) => void,
): FeasibilityClient {
  let latest = -1;
  let inFlight: WorkerRequest | undefined;
  let pending: WorkerRequest | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: Unsubscribe | undefined;
  let disposed = false;

  function clearInFlight() {
    clearTimeout(deadline);
    deadline = undefined;
    inFlight = undefined;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInFlight();
    pending = undefined;
    unsubscribe?.();
    transport.dispose();
  }

  function fail(message: string) {
    if (disposed) return;
    dispose();
    onFailure(message);
  }

  function sendPending() {
    if (inFlight || !pending || disposed) return;
    const request = pending;
    inFlight = request;
    pending = undefined;
    deadline = setTimeout(() => {
      if (inFlight === request) fail('The feasibility calculation timed out. Retry to start a fresh worker for the current scenario.');
    }, FEASIBILITY_TIMEOUT_MS);
    try {
      transport.send(request);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'The request could not be sent to the worker.');
    }
  }

  unsubscribe = transport.listen((response) => {
    if (disposed || !inFlight || !isCurrentResponse(response, inFlight.revision)) return;
    clearInFlight();
    if (isCurrentResponse(response, latest)) onResponse(response);
    sendPending();
  }, fail);
  if (disposed) unsubscribe();

  return {
    submit(request) {
      if (disposed || request.revision <= latest) return;
      latest = request.revision;
      pending = request;
      sendPending();
    },
    invalidate(revision) {
      if (disposed || revision <= latest) return;
      latest = revision;
      pending = undefined;
    },
    dispose,
  };
}
