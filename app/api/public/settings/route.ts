import { publicSettings } from "@/app/public-data";
import { getSiteSettings } from "@/lib/db";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return publicJson({ settings: publicSettings(await getSiteSettings()) });
  } catch {
    return unavailable(request);
  }
}
