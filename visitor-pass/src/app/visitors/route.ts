import { SignInExpired } from "@/lib/iden";
import { adminAction, backHome, errorMessage } from "@/lib/session";
import { createVisitor } from "@/lib/visitors";

/** Create one visitor account, as the signed-in administrator. */
export const POST = adminAction(async (session, admin) => {
  try {
    session.pass = await createVisitor(admin);
    return backHome(session);
  } catch (error) {
    if (error instanceof SignInExpired) session.admin = null;
    return backHome(session, "error", `No visitor was created. ${errorMessage(error)}`);
  }
});
