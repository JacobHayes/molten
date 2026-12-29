// The harness of a rehearsal: the kinds of connection there really are, and no model behind any. The runner takes up
// what the copied records have waiting, and nobody's provider may hear of that.
export { describeKinds } from "../runner/harness/index.mjs";

export const reason = "this is a rehearsal, which asks no model";
export const checkConnection = async () => ({ ok: false, reason });
export const createBackend = () => ({
  run: async ({ onEvent = () => {} }) => {
    onEvent({ type: "stop", stopReason: "error", error: reason });
    return { stopReason: "error", text: "", usage: undefined, error: reason };
  },
});
