import { headers } from "next/headers";
import { getAdminPath } from "./admin-path";

export async function getRequestAdminPath(): Promise<string> {
  const requestHeaders = await headers();
  return getAdminPath(requestHeaders.get("x-internal-admin-path"));
}
