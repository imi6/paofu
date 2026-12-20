import { after } from "next/server";
import { forbiddenResponse, notifySlack, recordHoneypotHit } from "@/lib/honeypot";
import { currentMember } from "@/lib/members";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handler(request: Request) {
  try {
    const member = await currentMember().catch(() => null);
    const hit = await recordHoneypotHit(request, member?.id ?? null);
    after(() => notifySlack(hit));
  } catch {
    // Always return the same response.
  }
  return forbiddenResponse();
}

export {
  handler as GET, handler as POST, handler as PUT, handler as PATCH,
  handler as DELETE, handler as HEAD, handler as OPTIONS,
};
