import { getGoldDataAdapter } from "@/lib/db/adapter";
import { resolveProviderConfig } from "@/lib/llm/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const adapter = getGoldDataAdapter();
    const providerCfg = resolveProviderConfig();
    const schema = await adapter.describeSchema();

    return Response.json({
      status: "ok",
      provider: providerCfg.provider,
      primaryModel: providerCfg.primaryModelName,
      fastModel: providerCfg.fastModelName,
      dataSource: adapter.source,
      dialect: adapter.dialect,
      tables: schema.map((t) => ({ name: t.name, rowCount: t.rowCount })),
    });
  } catch (err) {
    return Response.json(
      {
        status: "error",
        message: err instanceof Error ? err.message : "Health check failed",
      },
      { status: 500 },
    );
  }
}
