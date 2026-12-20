import { publicSettings } from "@/app/public-data";
import { getSiteSettings } from "@/lib/db";
import { guardRequest } from "@/lib/honeypot";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    return publicJson({ settings: publicSettings(await getSiteSettings()) });
  } catch {
    return unavailable(request);
  }
}
