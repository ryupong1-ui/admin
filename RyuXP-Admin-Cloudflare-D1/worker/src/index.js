const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const TABLES = new Set(["news", "projects", "downloads", "products"]);
const PUBLIC_FIELDS = {
  news: ["id","slug","title_th","title_en","title_zh","body_th","body_en","body_zh","status","published_at","created_at","updated_at"],
  projects: ["id","title_th","title_en","title_zh","description_th","description_en","description_zh","url","status","created_at","updated_at"],
  downloads: ["id","title_th","title_en","title_zh","description_th","description_en","description_zh","file_url","version","status","created_at","updated_at"],
  products: ["id","name_th","name_en","name_zh","description_th","description_en","description_zh","shopee_url","image_url","status","created_at","updated_at"]
};
const ALLOWED_FIELDS = {
  news: ["slug","title_th","title_en","title_zh","body_th","body_en","body_zh","status","published_at"],
  projects: ["title_th","title_en","title_zh","description_th","description_en","description_zh","url","status"],
  downloads: ["title_th","title_en","title_zh","description_th","description_en","description_zh","file_url","version","status"],
  products: ["name_th","name_en","name_zh","description_th","description_en","description_zh","shopee_url","image_url","status"]
};

function response(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = [env.ADMIN_ORIGIN, env.PUBLIC_ORIGIN].filter(Boolean);
  if (allowed.includes(origin)) {
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": "Content-Type",
      "vary": "Origin"
    };
  }
  return {};
}
function json(data, status, request, env, extra = {}) {
  return response(data, status, { ...corsHeaders(request, env), ...extra });
}
function randomId() {
  return crypto.randomUUID();
}
async function sha256(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 210000, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function parseCookies(request) {
  return Object.fromEntries((request.headers.get("Cookie") || "").split(";").map(v => v.trim()).filter(Boolean).map(v => {
    const i = v.indexOf("="); return [v.slice(0, i), decodeURIComponent(v.slice(i + 1))];
  }));
}
function cookie(value, maxAge) {
  return `rxp_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
async function getAdmin(request, env) {
  const raw = parseCookies(request).rxp_session;
  if (!raw) return null;
  const hash = await sha256(raw);
  const row = await env.DB.prepare(
    "SELECT admins.id, admins.email FROM sessions JOIN admins ON admins.id=sessions.admin_id WHERE sessions.token_hash=? AND sessions.expires_at > datetime('now')"
  ).bind(hash).first();
  return row || null;
}
function validOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return !origin || [env.ADMIN_ORIGIN, env.PUBLIC_ORIGIN].includes(origin);
}
async function bodyJson(request) {
  try { return await request.json(); } catch { return null; }
}
function cleanPayload(table, input) {
  const out = {};
  for (const field of ALLOWED_FIELDS[table]) {
    if (Object.prototype.hasOwnProperty.call(input || {}, field)) {
      const value = input[field];
      if (typeof value === "string" && value.length > 20000) throw new Error(`${field} is too long`);
      if (["status"].includes(field) && !["draft","published"].includes(value)) throw new Error("Invalid status");
      out[field] = value == null ? "" : String(value);
    }
  }
  return out;
}
async function listPublic(request, env, table) {
  const fields = PUBLIC_FIELDS[table].join(",");
  const rows = await env.DB.prepare(`SELECT ${fields} FROM ${table} WHERE status='published' ORDER BY created_at DESC LIMIT 100`).all();
  return json({ data: rows.results || [] }, 200, request, env);
}
async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (!validOrigin(request, env)) return json({ error: "Origin not allowed" }, 403, request, env);

  if (path === "/api/health" && request.method === "GET") return json({ ok: true, service: "RyuXP API" }, 200, request, env);

  if (path === "/api/auth/login" && request.method === "POST") {
    const input = await bodyJson(request);
    if (!input || typeof input.email !== "string" || typeof input.password !== "string") return json({ error: "กรุณากรอกอีเมลและรหัสผ่าน" }, 400, request, env);
    const email = input.email.trim().toLowerCase();
    const admin = await env.DB.prepare("SELECT id,email,password_hash FROM admins WHERE email=?").bind(email).first();
    if (!admin) return json({ error: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" }, 401, request, env);
    const [salt, stored] = admin.password_hash.split(":");
    const calculated = await passwordHash(input.password, salt);
    if (calculated !== stored) return json({ error: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" }, 401, request, env);
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2,"0")).join("");
    const tokenHash = await sha256(token);
    await env.DB.prepare("INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES(?,?,datetime('now','+8 hours'))").bind(tokenHash, admin.id).run();
    return json({ ok: true, admin: { id: admin.id, email: admin.email } }, 200, request, env, { "set-cookie": cookie(token, 28800) });
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    const raw = parseCookies(request).rxp_session;
    if (raw) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(raw)).run();
    return json({ ok: true }, 200, request, env, { "set-cookie": cookie("", 0) });
  }

  if (path === "/api/contact" && request.method === "POST") {
    const input = await bodyJson(request);
    if (!input || !String(input.name || "").trim() || !String(input.message || "").trim()) return json({ error: "กรุณากรอกข้อมูลที่จำเป็น" }, 400, request, env);
    if (String(input.message).length > 10000) return json({ error: "ข้อความยาวเกินไป" }, 400, request, env);
    await env.DB.prepare("INSERT INTO messages(id,name,email,subject,message) VALUES(?,?,?,?,?)")
      .bind(randomId(), String(input.name).slice(0,150), String(input.email || "").slice(0,200), String(input.subject || "").slice(0,200), String(input.message)).run();
    return json({ ok: true }, 201, request, env);
  }

  const publicMatch = path.match(/^\/api\/public\/(news|projects|downloads|products)$/);
  if (publicMatch && request.method === "GET") return listPublic(request, env, publicMatch[1]);

  const admin = await getAdmin(request, env);
  if (!admin) return json({ error: "กรุณาเข้าสู่ระบบใหม่" }, 401, request, env);

  if (path === "/api/auth/me" && request.method === "GET") return json({ admin }, 200, request, env);

  if (path === "/api/dashboard" && request.method === "GET") {
    const counts = {};
    for (const table of [...TABLES, "messages"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first();
      counts[table] = row?.total || 0;
    }
    return json({ counts }, 200, request, env);
  }

  if (path === "/api/messages" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM messages ORDER BY created_at DESC LIMIT 200").all();
    return json({ data: rows.results || [] }, 200, request, env);
  }
  const messageMatch = path.match(/^\/api\/messages\/([a-f0-9-]+)$/i);
  if (messageMatch && request.method === "PATCH") {
    const input = await bodyJson(request);
    if (!input || !["unread","read","archived"].includes(input.status)) return json({ error: "Invalid status" }, 400, request, env);
    await env.DB.prepare("UPDATE messages SET status=? WHERE id=?").bind(input.status, messageMatch[1]).run();
    return json({ ok: true }, 200, request, env);
  }
  if (messageMatch && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM messages WHERE id=?").bind(messageMatch[1]).run();
    return json({ ok: true }, 200, request, env);
  }

  const match = path.match(/^\/api\/(news|projects|downloads|products)(?:\/([a-f0-9-]+))?$/i);
  if (match) {
    const table = match[1], id = match[2];
    if (request.method === "GET") {
      const rows = await env.DB.prepare(`SELECT * FROM ${table} ORDER BY created_at DESC LIMIT 500`).all();
      return json({ data: rows.results || [] }, 200, request, env);
    }
    if (request.method === "POST" && !id) {
      const input = await bodyJson(request);
      if (!input) return json({ error: "Invalid JSON" }, 400, request, env);
      let payload;
      try { payload = cleanPayload(table, input); } catch (e) { return json({ error: e.message }, 400, request, env); }
      if (table === "news" && !payload.slug) return json({ error: "กรุณาระบุ slug" }, 400, request, env);
      const keys = Object.keys(payload);
      const recordId = randomId();
      const columns = ["id", ...keys, "created_at", "updated_at"];
      const values = [recordId, ...keys.map(k => payload[k])];
      const placeholders = [...values.map(() => "?"), "datetime('now')", "datetime('now')"].join(",");
      try {
        await env.DB.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${placeholders})`).bind(...values).run();
      } catch (e) { return json({ error: "บันทึกไม่สำเร็จ ตรวจสอบ slug หรือข้อมูลซ้ำ" }, 409, request, env); }
      return json({ ok: true, id: recordId }, 201, request, env);
    }
    if (request.method === "PATCH" && id) {
      const input = await bodyJson(request);
      if (!input) return json({ error: "Invalid JSON" }, 400, request, env);
      let payload;
      try { payload = cleanPayload(table, input); } catch (e) { return json({ error: e.message }, 400, request, env); }
      const keys = Object.keys(payload);
      if (!keys.length) return json({ error: "ไม่มีข้อมูลสำหรับแก้ไข" }, 400, request, env);
      const sets = keys.map(k => `${k}=?`).concat("updated_at=datetime('now')").join(",");
      try {
        await env.DB.prepare(`UPDATE ${table} SET ${sets} WHERE id=?`).bind(...keys.map(k => payload[k]), id).run();
      } catch (e) { return json({ error: "แก้ไขไม่สำเร็จ ตรวจสอบข้อมูลซ้ำ" }, 409, request, env); }
      return json({ ok: true }, 200, request, env);
    }
    if (request.method === "DELETE" && id) {
      await env.DB.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id).run();
      return json({ ok: true }, 200, request, env);
    }
  }
  return json({ error: "Not found" }, 404, request, env);
}
export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (error) {
      console.error("API error", error);
      return response({ error: "Internal server error" }, 500);
    }
  }
};
