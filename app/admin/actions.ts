"use server";

import { redirect } from "next/navigation";
import { clearAdminSession } from "../../lib/auth";
import { getRequestAdminPath } from "../../lib/request-admin-path";

export async function logoutAction(): Promise<void> {
  await clearAdminSession();
  redirect((await getRequestAdminPath()) + "/login");
}
