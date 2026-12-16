import { publicMarket } from "@/app/public-data";
import { getMarket } from "@/lib/market";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return publicJson(publicMarket(await getMarket()));
  } catch {
    return unavailable(request);
  }
}
