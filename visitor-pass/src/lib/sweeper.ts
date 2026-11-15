// End of day: visitor accounts from before today are deactivated.
//
// This app holds no credential of its own, so the sweep runs on an
// administrator's sign-in: when one signs in, on every page load, and every
// five minutes while any administrator is signed in (a booth left open over
// midnight retires yesterday's visitors by itself). With nobody signed in, the
// sweep waits for the next administrator.

import { errorMessage, SESSIONS, type Admin } from "./session";
import { retireVisitors } from "./visitors";

const EVERY = 5 * 60 * 1000;

const state = globalThis as typeof globalThis & {
  visitorSweeper?: ReturnType<typeof setInterval>;
  visitorSweepLast?: { at: number; retired: number; error?: string };
};

export function lastSweep() {
  return state.visitorSweepLast;
}

/** Retire yesterday's visitors as this administrator. Never throws. */
export async function sweep(admin: Admin): Promise<number> {
  try {
    const retired = await retireVisitors(admin);
    state.visitorSweepLast = { at: Date.now(), retired };
    return retired;
  } catch (error) {
    state.visitorSweepLast = { at: Date.now(), retired: 0, error: errorMessage(error) };
    return 0;
  }
}

/** Start the background sweep, once per process. */
export function ensureSweeper() {
  if (state.visitorSweeper) return;
  state.visitorSweeper = setInterval(async () => {
    // Any one signed-in administrator will do.
    for (const session of SESSIONS.values()) {
      if (!session.admin) continue;
      await sweep(session.admin);
      if (!state.visitorSweepLast?.error) return;
    }
  }, EVERY);
  state.visitorSweeper.unref?.();
}
