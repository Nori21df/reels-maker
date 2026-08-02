import { redirect } from "next/navigation";
import { auth } from "../auth";

export async function requireUser(returnTo = "/dashboard") {
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?callbackUrl=${encodeURIComponent(returnTo)}`);
  return session.user;
}

export async function getApiUser() {
  const session = await auth();
  return session?.user?.id ? session.user : null;
}

