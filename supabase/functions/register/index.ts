// Family registration without a confirmation email.
// Creates the account already confirmed; the portal then signs the family in.
// The handle_new_user() trigger reads user_metadata to create the profile and boys.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let f: Record<string, unknown>;
  try { f = await req.json(); } catch { return json({ error: "Bad request" }, 400); }

  const email = str(f.email, 200).toLowerCase();
  const password = String(f.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Please enter a valid email address." }, 400);
  if (email.endsWith("@sons.projectdhulfiqar.org")) return json({ error: "Please use the parent's email address." }, 400);
  if (password.length < 8 || password.length > 72) return json({ error: "Password must be at least 8 characters." }, 400);
  const boys = Array.isArray(f.boys) ? f.boys.slice(0, 8) : [];
  if (!boys.length) return json({ error: "Please add at least one son." }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { parent_name: str(f.parent_name, 120), phone: str(f.phone, 40), boys },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message))
      return json({ error: "This email is already registered. Sign in instead, or use \"Forgot password\"." }, 409);
    return json({ error: error.message }, 400);
  }
  return json({ ok: true });
});
