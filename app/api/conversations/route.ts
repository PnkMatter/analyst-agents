import { NextRequest } from "next/server";
import { getMemoryStore } from "@/lib/db/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const store = getMemoryStore();
  const conversations = await store.listConversations(30);
  return Response.json({ conversations });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return Response.json({ error: "Missing conversation id." }, { status: 400 });
  }
  const store = getMemoryStore();
  await store.deleteConversation(id);
  return Response.json({ deleted: id });
}
