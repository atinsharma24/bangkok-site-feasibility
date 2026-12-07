import { expect, it, vi } from 'vitest';
import type { WorkerRequest, WorkerResponse } from '../../src/contracts/worker';
import { fixture } from '../geometry/fixtures';

it('receives compute messages and posts cloneable responses from the worker entry', async () => {
  const posted: WorkerResponse[] = [];
  const scope = Object.assign(new EventTarget(), {
    postMessage: (response: WorkerResponse) => posted.push(structuredClone(response)),
  });
  vi.stubGlobal('self', scope);
  try {
    await import('../../src/worker/feasibility.worker');
    const site = fixture();
    const message: WorkerRequest = { type: 'compute', revision: site.revision, site };
    const stale: WorkerRequest = { ...message, revision: site.revision + 1 };
    for (const data of [message, stale]) {
      scope.dispatchEvent(new MessageEvent('message', { data: structuredClone(data) }));
    }
    expect(posted).toHaveLength(2);
    const [response, invalid] = posted;
    expect(response).toMatchObject({ type: 'result', revision: message.revision });
    if (response?.type !== 'result') throw new Error('Expected a computed result.');
    expect(response.concepts).toHaveLength(2);
    expect(response.reports).toHaveLength(2);
    for (const [index, report] of response.reports.entries()) {
      expect(report).toMatchObject({
        revision: message.revision, inputHash: response.inputHash, conceptId: response.concepts[index]!.id,
      });
    }
    expect(invalid).toMatchObject({ type: 'invalid-input', revision: stale.revision });
  } finally {
    vi.unstubAllGlobals();
  }
});
