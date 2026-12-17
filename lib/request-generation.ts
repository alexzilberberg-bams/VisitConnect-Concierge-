// Ignore results from an earlier screen load, including its error/finally handlers.
// This does not cancel a server mutation that has already been sent.
export function requestGeneration() {
  let generation = 0;
  return {
    begin() {
      const current = ++generation;
      return () => current === generation;
    },
    invalidate() { generation++; },
  };
}
