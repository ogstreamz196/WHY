import { createServerFn } from "@tanstack/react-start";
import { gatewayFetch, type PaddleEnv } from "@/lib/paddle.server";

export const resolvePaddlePrice = createServerFn({ method: "GET" })
  .inputValidator((data: { priceId: string; environment: PaddleEnv }) => data)
  .handler(async ({ data }) => {
    // Off Lovable (no LOVABLE_API_KEY) there's no gateway to look up Lovable's
    // price names: use a real Paddle price id (pri_…) as given, or one set for
    // this plan as PADDLE_PRICE_<PLAN> (e.g. PADDLE_PRICE_WHY_PLUS_MONTHLY).
    if (!process.env.LOVABLE_API_KEY) {
      if (data.priceId.startsWith("pri_")) return data.priceId;
      const envKey = `PADDLE_PRICE_${data.priceId.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
      const id = process.env[envKey];
      if (!id) throw new Error(`Price not set up: add ${envKey}`);
      return id;
    }
    const response = await gatewayFetch(
      data.environment,
      `/prices?external_id=${encodeURIComponent(data.priceId)}`,
    );
    const result = (await response.json()) as { data?: Array<{ id: string }> };
    if (!result.data?.length) throw new Error("Price not found");
    return result.data[0].id;
  });
