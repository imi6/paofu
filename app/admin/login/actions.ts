"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInAdmin } from "@/lib/auth";
import { adminHome } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { clientAddress } from "@/lib/request-body";

export async function loginAction(formData: FormData): Promise<void> {
  const adminPath = await getRequestAdminPath();
  const address = clientAddress(await headers());
  const username = formData.get("username");
  const password = formData.get("password");
  const totp = formData.get("totp");
  const result = await signInAdmin(
    typeof username === "string" ? username : "",
    typeof password === "string" ? password : "",
    address,
    typeof totp === "string" ? totp : "",
    formData.get("cf-turnstile-response"),
  );
  if (result !== "ok") redirect(`${adminPath}/login?error=${result}`);
  redirect(await adminHome(adminPath));
}
