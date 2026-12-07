import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerRequest, WorkerResponse } from '../../src/contracts';
import { BANGKOK_UI_PROJECTION, createCoordinates } from '../../src/map/coordinates';
import { createFeasibilityClient, FEASIBILITY_TIMEOUT_MS, type FeasibilityTransport } from '../../src/ui/feasibilityClient';
import { buildScenario, demoDraft } from '../../src/ui/scenario';

function setup() {
  let receive!: (response: WorkerResponse) => void;
  let fail!: (message: string) => void;
  const transport: FeasibilityTransport = {
    send: vi.fn(),
    listen(respond, failed) {
      receive = respond;
      fail = failed;
      return vi.fn();
    },
    dispose: vi.fn(),
  };
  const display = vi.fn();
  const failure = vi.fn();
  const client = createFeasibilityClient(transport, display, failure);
  const coord = createCoordinates(BANGKOK_UI_PROJECTION);
  const request = (revision: number): WorkerRequest =>
    ({ type: 'compute', revision, site: buildScenario(demoDraft(coord), revision, coord)! });
  const respond = (revision: number) => receive({ type: 'invalid-input', revision, issues: [] });
  return { client, transport, display, failure, request, respond, fail };
}

describe('latest-only worker client', () => {
  it('posts one request at a time, discards stale responses and replaces pending input', () => {
    const { client, transport, display, request, respond } = setup();
    client.submit(request(1));
    client.submit(request(2));
    client.submit(request(3));
    expect(transport.send).toHaveBeenCalledTimes(1);
    respond(3); // An unsolicited future revision is ignored.
    expect(transport.send).toHaveBeenCalledTimes(1);
    respond(1);
    expect(transport.send).toHaveBeenCalledTimes(2);
    expect(transport.send).toHaveBeenLastCalledWith(request(3));
    expect(display).not.toHaveBeenCalled();
    respond(1);
    respond(3);
    expect(display).toHaveBeenCalledExactlyOnceWith({ type: 'invalid-input', revision: 3, issues: [] });
  });

  it('invalidates pending work when the latest draft is incomplete', () => {
    const { client, transport, display, request, respond } = setup();
    client.submit(request(1));
    client.submit(request(2));
    client.invalidate(3);
    respond(1);
    client.submit(request(2));
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(display).not.toHaveBeenCalled();
    client.submit(request(4));
    respond(4);
    expect(display).toHaveBeenCalledOnce();
  });

  it('reports a transport failure and stops accepting results after disposal', () => {
    const { client, transport, display, failure, request, respond, fail } = setup();
    client.submit(request(1));
    client.submit(request(2));
    fail('worker crashed');
    respond(1);
    client.submit(request(3));
    client.dispose();
    client.dispose();
    respond(3);
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledExactlyOnceWith('worker crashed');
    expect(transport.dispose).toHaveBeenCalledTimes(1);
    expect(display).not.toHaveBeenCalled();
  });
});

describe('worker response deadline', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('terminates a hung worker, drops its queued and late results, and can retry on a fresh transport', () => {
    const previous = setup();
    previous.client.submit(previous.request(1));
    previous.client.submit(previous.request(2));
    vi.advanceTimersByTime(FEASIBILITY_TIMEOUT_MS);
    expect(previous.failure).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('timed out'));
    expect(previous.transport.dispose).toHaveBeenCalledOnce();
    expect(previous.transport.send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    previous.client.dispose();

    const retry = setup();
    retry.client.submit(retry.request(2));
    previous.respond(1);
    previous.respond(2);
    expect(previous.display).not.toHaveBeenCalled();
    expect(retry.display).not.toHaveBeenCalled();
    retry.respond(2);
    expect(retry.display).toHaveBeenCalledOnce();
    expect(retry.failure).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    retry.client.dispose();
  });

  it('clears only the completed revision deadline and gives the newest queued request its own deadline', () => {
    const { client, failure, display, request, respond } = setup();
    client.submit(request(1));
    client.submit(request(2));
    vi.advanceTimersByTime(FEASIBILITY_TIMEOUT_MS - 1);
    respond(1);
    vi.advanceTimersByTime(1);
    expect(failure).not.toHaveBeenCalled();
    expect(display).not.toHaveBeenCalled();
    respond(1);
    expect(vi.getTimerCount()).toBe(1);
    respond(2);
    expect(display).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 2 }));
    expect(vi.getTimerCount()).toBe(0);
    client.dispose();
  });

  it('clears the in-flight deadline on transport failure or disposal', () => {
    const failed = setup();
    failed.client.submit(failed.request(1));
    failed.fail('worker stopped');
    expect(vi.getTimerCount()).toBe(0);

    const disposed = setup();
    disposed.client.submit(disposed.request(1));
    disposed.client.invalidate(2);
    disposed.client.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(FEASIBILITY_TIMEOUT_MS);
    expect(failed.failure).toHaveBeenCalledExactlyOnceWith('worker stopped');
    expect(disposed.failure).not.toHaveBeenCalled();
  });
});
