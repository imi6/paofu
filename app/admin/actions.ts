"use server";

import { redirect } from "next/navigation";
import { clearAdminSession } from "../../lib/auth";
import { getAdminPath } from "../../lib/admin-path";

export async function logoutAction(): Promise<void> {
  await clearAdminSession();
  redirect(getAdminPath() + "/login");
}
