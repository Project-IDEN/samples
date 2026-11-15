import { ADMIN_REQUEST_SCOPE } from "@/lib/config";
import { startSignIn } from "@/lib/authorize";
import { action, backHome, errorMessage } from "@/lib/session";

/**
 * The administrator signs in. prompt=login: the booth is a shared screen, so
 * whoever operates it proves who they are now, not whoever's IDEN session the
 * browser happens to hold.
 */
export const POST = action(async (session) => {
  try {
    return await startSignIn(session, "admin", ADMIN_REQUEST_SCOPE, { prompt: "login" });
  } catch (error) {
    return backHome(session, "error", errorMessage(error));
  }
});
