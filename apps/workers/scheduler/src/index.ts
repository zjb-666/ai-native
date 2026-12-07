import { connect, StringCodec } from "nats";
import { loadEnv } from "@nativeoffice/config";

const sc = StringCodec();

const CAPABILITIES = new Set(["code", "test", "docs", "ops", "browser", "api_test"]);

export type PlanStep = { title: string; capability: string };

function parsePlanFromLlm(text: string): PlanStep[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const jsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (jsonMatch?.[1] ?? trimmed).trim();
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!Array.isArray(parsed)) return null;
    const steps: PlanStep[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const title = String((item as Record<string, unknown>).title ?? "").trim();
      const capability = String((item as Record<string, unknown>).capability ?? "code").trim();
      if (!title) continue;
      steps.push({ title, capability: CAPABILITIES.has(capability) ? capability : "code" });
    }
    return steps.length ? steps : null;
  } catch {
    return null;
  }
}

function fallbackPlan(goal: string): PlanStep[] {
  const g = goal.trim() || "未命名目标";
  return [
    { title: `澄清目标：${g.slice(0, 80)}`, capability: "code" },
    { title: "执行主路径并记录结果", capability: "test" },
    { title: "输出文档与后续建议", capability: "docs" },
  ];
}

async function callLLM(env: ReturnType<typeof loadEnv>, goal: string) {
  if (!env.SCHEDULER_LLM_BASE_URL || !env.SCHEDULER_LLM_API_KEY) return null;
  const res = await fetch(`${env.SCHEDULER_LLM_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.SCHEDULER_LLM_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.SCHEDULER_LLM_MODEL,
      messages: [
        {
          role: "system",
          content:
            "你是超级智能体调度器。把用户目标拆成 2-5 个可执行子任务 JSON 数组，每项含 title,capability(code|test|docs|ops|browser|api_test)。只输出 JSON。",
        },
        { role: "user", content: goal },
      ],
      temperature: 0.2,
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; usage?: { total_tokens?: number } };
  const text = data.choices?.[0]?.message?.content ?? "[]";
  return { text, tokens: data.usage?.total_tokens ?? 0 };
}

async function main() {
  const env = loadEnv(process.env);
  const nc = await connect({ servers: env.NATS_URL });
  const sub = nc.subscribe("no.scheduler.decompose");
  console.log("worker-scheduler listening");
  for await (const msg of sub) {
    const event = JSON.parse(sc.decode(msg.data)) as {
      goal: string;
      tenantId: string;
      spaceId: string;
      requestId: string;
    };
    const result = await callLLM(env, event.goal);
    const parsed = result?.text ? parsePlanFromLlm(result.text) : null;
    const plan = parsed ?? fallbackPlan(event.goal);
    const planSource = parsed ? "llm" : "fallback";

    nc.publish(
      "no.scheduler.plan",
      sc.encode(
        JSON.stringify({
          ...event,
          plan,
          planSource,
          stepCount: plan.length,
          hopLimitDefault: 5,
          tokens: result?.tokens ?? 0,
          llm: result?.text ?? null,
        }),
      ),
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});