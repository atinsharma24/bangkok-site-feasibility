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

export function createFeasibilityClient(
  transport: FeasibilityTransport,
  onResponse: (response: WorkerResponse) => void,
  onFailure: (message: string) => void,
): FeasibilityClient {
  let latest = -1;
  let inFlight: WorkerRequest | undefined;
  let pending: WorkerRequest | undefined;
  let failure: string | undefined;
  let disposed = false;

  function fail(message: string) {
    if (disposed || failure !== undefined) return;
    failure = message;
    inFlight = undefined;
    pending = undefined;
    onFailure(message);
  }

  function sendPending() {
    if (inFlight || !pending || failure !== undefined || disposed) return;
    inFlight = pending;
    pending = undefined;
    try {
      transport.send(inFlight);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'The request could not be sent to the worker.');
    }
  }

  const unsubscribe = transport.listen((response) => {
    if (disposed || !inFlight || !isCurrentResponse(response, inFlight.revision)) return;
    inFlight = undefined;
    if (isCurrentResponse(response, latest)) onResponse(response);
    sendPending();
  }, fail);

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
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      transport.dispose();
    },
  };
}
