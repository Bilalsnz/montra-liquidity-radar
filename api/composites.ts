export default async function handler(req: any, res: any) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const sort = String(req.query?.sort ?? "held");
  const allowedSort = new Set(["new", "holders", "held", "change"]);
  const filter = String(req.query?.filter ?? "all");
  const allowedFilter = new Set(["all", "priced", "held"]);
  const limit = Math.min(100, Math.max(1, Number(req.query?.limit ?? 100) || 100));
  if (!allowedSort.has(sort) || !allowedFilter.has(filter)) return res.status(400).json({ error: "Invalid sort or filter" });
  const cursor = typeof req.query?.cursor === "string" ? req.query.cursor : "";
  const url = new URL("https://composites.montramarkets.xyz/api/composites");
  url.searchParams.set("sort", sort);
  url.searchParams.set("filter", filter);
  url.searchParams.set("limit", String(limit));
  if (cursor) url.searchParams.set("cursor", cursor);
  try {
    const upstream = await fetch(url.toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    const body = await upstream.json();
    if (!upstream.ok) return res.status(upstream.status).json({ error: "Composite data provider returned an error", detail: body?.error ?? null });
    res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
    return res.status(200).json(body);
  } catch (error) {
    console.error("[composites-api]", error);
    return res.status(502).json({ error: "Composite data is temporarily unavailable" });
  }
}
