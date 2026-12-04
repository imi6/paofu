"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminSession, verifyAdminCredentials } from "../../../lib/auth";
import { getAdminPath, isValidAdminPath } from "../../../lib/admin-path";

interface AttemptState {
  count: number;
  startedAt: number;
}

const attempts = new Map<string, AttemptState>();
const attemptWindowMs = 15 * 60 * 1000;
const maxAttempts = 8;

function getRequestKey(headerValues: Pick<Headers, "get">): string {
  const forwarded = headerValues.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = headerValues.get("x-real-ip")?.trim();
  return realIp || forwarded || "unknown";
}

function getLoginPathFromRequest(headerValues: Pick<Headers, "get">): string {
  const middlewareAdminPath = headerValues.get("x-internal-admin-path");
  if (middlewareAdminPath && isValidAdminPath(middlewareAdminPath)) {
    return middlewareAdminPath;
  }

  const referer = headerValues.get("referer");
  if (!referer) return getAdminPath();

  try {
    const pathname = new URL(referer).pathname.replace(/\/+$/, "");
    if (!pathname.endsWith("/login")) return getAdminPath();

    const requestedAdminPath = pathname.slice(0, -"/login".length);
    return isValidAdminPath(requestedAdminPath) ? requestedAdminPath : getAdminPath();
  } catch {
    return getAdminPath();
  }
}

export async function loginAction(formData: FormData): Promise<void> {
  const requestHeaders = await headers();
  const adminPath = getLoginPathFromRequest(requestHeaders);
  const requestKey = getRequestKey(requestHeaders);
  const now = Date.now();
  const currentAttempt = attempts.get(requestKey);
  const activeAttempt = currentAttempt && now - currentAttempt.startedAt < attemptWindowMs
    ? currentAttempt
    : { count: 0, startedAt: now };

  if (activeAttempt.count >= maxAttempts) {
    redirect(adminPath + "/login?error=locked");
  }

  const username = String(formData.get("username") ?? "");
  const password = String(formData.get("password") ?? "");
  const accepted = await verifyAdminCredentials(username, password);

  if (!accepted) {
    attempts.set(requestKey, { count: activeAttempt.count + 1, startedAt: activeAttempt.startedAt });
    redirect(adminPath + "/login?error=invalid");
  }

  attempts.delete(requestKey);
  await createAdminSession();
  redirect(adminPath + "/stations");
}
