export type AccessState = "ready" | "checking" | "offline" | "denied";

// Only a fresh server response may uncover a suspended chat. A timer check
// leaves the chat mounted until it detects a change or a transport failure.
export function watchAssistAccess(
  revision: string,
  read: () => Promise<string>,
  update: (state: AccessState) => void,
  period = 30_000,
) {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  function cancel() {
    clearTimeout(timer);
    return ++generation;
  }
  function schedule() {
    timer = setTimeout(() => void check(false), period);
  }
  async function check(conceal = true) {
    if (stopped) return;
    const current = cancel();
    if (conceal) update("checking");
    let result: AccessState;
    try {
      result = (await read()) === revision ? "ready" : "denied";
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      result = status === 401 || status === 403 ? "denied" : "offline";
    }
    if (current !== generation || stopped) return;
    if (result === "denied") stopped = true;
    update(result);
    if (!stopped && result === "ready") schedule();
  }
  schedule();
  return {
    resume: () => check(),
    suspend() {
      cancel();
      if (!stopped) update("checking");
    },
    stop() {
      stopped = true;
      cancel();
    },
  };
}
