const origin = Deno.env.get("PORTAL_ORIGIN") || "https://mrhashimjaved.github.io";
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json",
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "apikey, authorization, content-type, x-des-session",
    "access-control-allow-methods": "POST, OPTIONS",
    "cache-control": "no-store",
  },
});

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json(null, 204);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const token = request.headers.get("x-des-session");
  if (!token) return json({ error: "Portal session required" }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid export request" }, 400); }
  const project = body?.project;
  const row = body?.row;
  if (!["gihd", "nsmhp"].includes(project) || !row || typeof row !== "object" || Array.isArray(row)) {
    return json({ error: "A project and one export row are required" }, 400);
  }

  const supabase = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const endpoint = Deno.env.get("DES_GOOGLE_SHEETS_WEB_APP_URL");
  if (!supabase || !anonKey || !endpoint || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint)) {
    return json({ error: "Google Sheets delivery is unavailable" }, 503);
  }
  try {
    const access = await fetch(`${supabase}/rest/v1/rpc/des_export_allowed`, {
      method: "POST",
      headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, "content-type": "application/json", "x-des-session": token },
      body: JSON.stringify({ project }),
      signal: AbortSignal.timeout(8000),
    });
    if (!access.ok) return json({ error: "Could not verify export permission" }, 503);
    if (await access.json() !== true) return json({ error: "Export permission required" }, 403);
  } catch {
    return json({ error: "Could not verify export permission" }, 503);
  }

  try {
    const signal = AbortSignal.timeout(20000);
    let response = await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...row, qc_exported: true }), redirect: "manual", signal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location?.startsWith("https://script.googleusercontent.com/")) return json({ receipt: "unconfirmed" });
      response = await fetch(location, { redirect: "error", signal });
    }
    if (!response.ok) return json({ receipt: "unconfirmed" });
    const receipt = await response.json();
    if (receipt?.ok === false) return json({ receipt: "rejected" });
    // The existing Apps Script returns ok:true only after appending this row.
    if (receipt?.ok === true && (receipt.rows_written === undefined || receipt.rows_written === 1)) {
      return json({ receipt: "confirmed", rows_confirmed: 1 });
    }
  } catch {
    // The destination may have written the row before a response was lost.
  }
  return json({ receipt: "unconfirmed" });
});
