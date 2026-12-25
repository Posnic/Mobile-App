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
  let suspended = false;
  let picker = false;
  let confirm: ((allowed: boolean) => void) | undefined;
  function finish(allowed: boolean) {
    const pending = confirm;
    confirm = undefined;
    pending?.(allowed);
  }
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
    finish(result === "ready");
    if (!stopped && result === "ready") schedule();
  }
  schedule();
  return {
    resume() {
      suspended = false;
      return check();
    },
    // Android's system directory picker backgrounds the app. Keep only the
    // pending export mounted behind the access screen until revalidation.
    picking: () => picker,
    beginExport() {
      if (picker || stopped || suspended) return;
      picker = true;
      let closed = false;
      let used = false;
      return {
        authorize(): Promise<boolean> {
          if (closed || used || stopped) return Promise.resolve(false);
          used = true;
          return new Promise((resolve) => {
            const timeout = setTimeout(() => finish(false), 65000);
            confirm = (allowed) => {
              clearTimeout(timeout);
              resolve(allowed);
            };
            // The activity result may precede foregrounding. In that case
            // resume() performs this check after the app becomes active.
            if (!suspended) void check(false);
          });
        },
        release() {
          if (closed) return;
          closed = true;
          picker = false;
          finish(false);
        },
      };
    },
    suspend() {
      suspended = true;
      cancel();
      if (!stopped) update("checking");
    },
    stop() {
      finish(false);
      stopped = true;
      cancel();
    },
  };
}
