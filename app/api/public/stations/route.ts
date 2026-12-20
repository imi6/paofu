import { publicStation } from "@/app/public-data";
import { getPublicStations } from "@/lib/db";
import { guardRequest } from "@/lib/honeypot";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    const stations = await getPublicStations();
    return publicJson({ stations: stations.map(publicStation) });
  } catch {
    return unavailable(request);
  }
}
