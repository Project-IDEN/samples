import { SignInExpired } from "@/lib/iden";
import { adminAction, backHome, errorMessage } from "@/lib/session";
import { retireVisitors } from "@/lib/visitors";

/** Deactivate every visitor account now, today's included. */
export const POST = adminAction(async (session, admin) => {
  try {
    const count = await retireVisitors(admin, { all: true });
    session.pass = null;
    return backHome(session, "ok", `${count} visitor account${count === 1 ? "" : "s"} deactivated.`);
  } catch (error) {
    if (error instanceof SignInExpired) session.admin = null;
    return backHome(session, "error", `Stopped partway: ${errorMessage(error)} Press it again to finish.`);
  }
});
