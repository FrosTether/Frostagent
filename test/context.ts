/** Just enough of ExecutionContext to let a test wait for work that outlives the response. */
export function createExecutionContextStub() {
  const pending: Promise<unknown>[] = [];
  const stub = {
    waitUntil: (work: Promise<unknown>) => void pending.push(work),
    passThroughOnException: () => {},
    settled: () => Promise.all(pending),
  };
  return stub as unknown as ExecutionContext & { settled(): Promise<unknown[]> };
}
