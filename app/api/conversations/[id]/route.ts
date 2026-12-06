import { NextRequest } from "next/server";
import { getMemoryStore } from "@/lib/db/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const store = getMemoryStore();
  const messages = await store.getMessages(id);
  return Response.json({ conversationId: id, messages });
}
