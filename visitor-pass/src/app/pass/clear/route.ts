import { action, backHome } from "@/lib/session";

/** Take the password off the screen. */
export const POST = action(async (session) => {
  session.pass = null;
  return backHome(session);
});
