// Deploy with --no-verify-jwt. The DES session is checked against des_session below.
const origin = Deno.env.get("PORTAL_ORIGIN") || "https://mrhashimjaved.github.io";
const sheetId = Deno.env.get("ASSIGNMENT_SHEET_ID") || "165WCVMs9ttRIusrSq0blf4-OB8UnNbh04wXvqjW7MvE";

function response(body: unknown, status = 200) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: {
    "content-type": "application/json", "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, apikey, content-type, x-des-session",
    "access-control-allow-methods": "GET, OPTIONS", "cache-control": "no-store",
  } });
}
function base64url(data: Uint8Array) {
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function googleToken() {
  const credentials = JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "{}");
  if (!credentials.client_email || !credentials.private_key) throw new Error("Google service account is not configured");
  const key = Uint8Array.from(atob(credentials.private_key.replace(/-----[^-]+-----|\s/g, "")), (character) => character.charCodeAt(0));
  const imported = await crypto.subtle.importKey("pkcs8", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const header = base64url(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claim = base64url(encoder.encode(JSON.stringify({ iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
  const unsigned = `${header}.${claim}`;
  const signature = base64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", imported, encoder.encode(unsigned))));
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }) });
  if (!tokenResponse.ok) throw new Error(`Google authorization failed (${tokenResponse.status})`);
  return (await tokenResponse.json()).access_token as string;
}
function normalize(value: string) { return value.trim().replace(/\s+/g, " ").toLowerCase(); }
function schoolAliases(value: string) {
  const school = normalize(value);
  const parts = school.match(/^([bg]\d+)\.\s*(.+)$/);
  return parts ? [school, parts[1], parts[2]] : [school];
}
function locationKey(wave: string, school: string, className: string, section: string) {
  const sectionName = normalize(section).replace(/^(one section only|only one section|no section)$/, "").replace(/^section\s*/, "");
  return JSON.stringify([normalize(wave), school, normalize(className).replace(/^class\s*/, ""), sectionName]);
}
function headerIndex(headers: string[], pattern: RegExp) { return headers.findIndex((header) => pattern.test(normalize(header))); }
function countRows(rows: string[][], tab: string) {
  if (!rows.length) return [];
  const headers = rows[0];
  const schoolCol = headerIndex(headers, /school/);
  const classCol = headerIndex(headers, /class/);
  const sectionCol = headerIndex(headers, /section/);
  const totalCol = headerIndex(headers, /^students present$/i);
  const waveCol = headerIndex(headers, /^assessment type$/i);
  if ([schoolCol, classCol, sectionCol, totalCol, waveCol].some((index) => index < 0)) {
    throw new Error(`${tab} needs school, class, section, Assessment type and Students Present columns`);
  }
  const counts = [];
  for (const [index, row] of rows.slice(1).entries()) {
    const school = (row[schoolCol] || "").trim();
    const className = (row[classCol] || "").trim();
    const section = (row[sectionCol] || "").trim();
    const wave = normalize(row[waveCol] || "");
    const total = (row[totalCol] || "").trim();
    const count = Number(total);
    if (!school || !className || !["pre", "post"].includes(wave) || !total || !Number.isSafeInteger(count) || count < 0) continue;
    counts.push({ school, className, section, wave, count, tab, sheetRows: [index + 2] });
  }
  return counts;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return response({}, 204);
  if (request.method !== "GET") return response({ error: "Method not allowed" }, 405);
  const project = new URL(request.url).searchParams.get("project");
  if (project !== "nsmhp") return response({ error: "No read-only source is configured for this project" }, 404);
  const session = request.headers.get("x-des-session");
  const ownProgress = new URL(request.url).searchParams.get("scope") === "my-progress";
  if (!session) return response({ error: "Portal session required" }, 401);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) return response({ error: "Supabase environment is incomplete" }, 503);
  const portalRpc = (name: string) => fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: "POST",
    headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, "x-des-session": session,
      "content-type": "application/json" }, body: "{}" });
  const access = await portalRpc("des_session");
  if (!access.ok) return response({ error: "Portal session check failed" }, 401);
  const users = await access.json();
  const user = users[0];
  const roles = ownProgress ? ["DEO"] : ["QC", "Admin", "Super User"];
  if (!user || user.must_change_password || !user.projects?.includes(project) || !roles.includes(user.role)) {
    return response({ error: "Project access required" }, 403);
  }
  try {
    const locations = new Set<string>();
    if (ownProgress) {
      const progress = await portalRpc("des_my_progress");
      if (!progress.ok) return response({ error: "Could not verify your assignments" }, 503);
      for (const row of await progress.json()) {
        if (row.project !== project || row.ambiguous) continue;
        for (const file of row.files) {
          if (file.assigned !== null) continue;
          for (const section of file.sections) {
            for (const school of schoolAliases(section.school)) {
              locations.add(locationKey(row.assessment_wave, school, section.class, section.section ?? ""));
            }
          }
        }
      }
      if (!locations.size) return response({ countColumn: "Students Present", counts: [] });
    }
    const token = await googleToken();
    const tabs = ["MM&F", "EASE"];
    const counts = [];
    for (const tab of tabs) {
      const range = encodeURIComponent(`'${tab}'!A:AZ`);
      const sheet = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`, {
        headers: { authorization: `Bearer ${token}` } });
      if (!sheet.ok) throw new Error(`Cannot read ${tab} (${sheet.status})`);
      counts.push(...countRows((await sheet.json()).values || [], tab));
    }
    if (ownProgress) {
      const scoped = counts.filter((row) => schoolAliases(row.school).some((school) =>
        locations.has(locationKey(row.wave, school, row.className, row.section))));
      return response({ countColumn: "Students Present", counts: scoped.map(({ school, className, section, wave, count }) =>
        ({ school, className, section, wave, count })) });
    }
    return response({ countColumn: "Students Present", counts });
  } catch (error) {
    return response({ error: error instanceof Error ? error.message : "Sheet count unavailable" }, 503);
  }
});
