import {
  ADMIN_PASSWORD,
  DEFAULT_DEO_PASSWORD,
  LEGACY_DEO_LIST,
  QC_USERS,
} from "./supabase-config.js";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";

const SESSION_KEY = "des_user";

// Hashes a password in-browser so plaintext passwords are not stored directly.
export async function hashPassword(password) {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function normalizeName(name) {
  return String(name || "").trim();
}

export function getFixedQcUser(name, password) {
  const cleanName = normalizeName(name);
  return QC_USERS.find(
    (user) =>
      user.name.toLowerCase() === cleanName.toLowerCase() &&
      user.password === password
  );
}

export function isAdminPassword(password) {
  return password === ADMIN_PASSWORD;
}

// Compares the entered password with either a SHA-256 hash or a legacy plaintext value.
export async function passwordMatches(storedPasswordHash, enteredPassword) {
  const enteredHash = await hashPassword(enteredPassword);
  return storedPasswordHash === enteredHash || storedPasswordHash === enteredPassword;
}

export function saveSession(user, stream) {
  const session = {
    id: user.id || null,
    name: user.name,
    role: user.role,
    stream: stream || null,
  };

  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  sessionStorage.setItem("deo", session.name);
  if (stream) sessionStorage.setItem("stream", stream);
  else sessionStorage.removeItem("stream");
  sessionStorage.removeItem("category");
  sessionStorage.removeItem("category_label");
  sessionStorage.removeItem("category_form");
  sessionStorage.removeItem("project");
  sessionStorage.removeItem("nsmhp_route");
}

export function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  } catch (error) {
    return null;
  }
}

export function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem("deo");
  sessionStorage.removeItem("stream");
  sessionStorage.removeItem("category");
  sessionStorage.removeItem("category_label");
  sessionStorage.removeItem("category_form");
  sessionStorage.removeItem("project");
  sessionStorage.removeItem("nsmhp_route");
}

// Ensures the two fixed QC users exist when run from a trusted SQL/admin context.
// The browser login flow does not call this because QC user writes should not
// be permitted through the public anon key.
export async function seedFixedQcUsers() {
  if (!isSupabaseConfigured) return;

  for (const user of QC_USERS) {
    const password_hash = await hashPassword(user.password);
    await supabase
      .from("users")
      .upsert(
        {
          name: user.name,
          password_hash,
          role: "QC",
        },
        { onConflict: "name" }
      );
  }
}

// Resets all DEO rows to the current default password policy.
export async function syncDefaultDeoPassword() {
  if (!isSupabaseConfigured) return;

  const password_hash = await hashPassword(DEFAULT_DEO_PASSWORD);
  const { error } = await supabase
    .from("users")
    .update({ password_hash })
    .eq("role", "DEO");

  if (error) throw error;
}

// Creates the configured legacy DEO names in Supabase so suggested users can log in.
export async function syncLegacyDeos() {
  if (!isSupabaseConfigured || LEGACY_DEO_LIST.length === 0) return;

  const password_hash = await hashPassword(DEFAULT_DEO_PASSWORD);
  const rows = LEGACY_DEO_LIST.map((name) => ({
    name,
    password_hash,
    role: "DEO",
  }));

  const { error } = await supabase
    .from("users")
    .upsert(rows, { onConflict: "name" });

  if (error) throw error;
}

// Finds a user by exact entered name, case-insensitively.
export async function findUserByName(name) {
  if (!isSupabaseConfigured) return null;

  const { data, error } = await supabase
    .from("users")
    .select("*")
    .ilike("name", normalizeName(name))
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function fetchUsers() {
  if (!isSupabaseConfigured) return [];

  const { data, error } = await supabase
    .from("users")
    .select("*")
    .order("name", { ascending: true });

  if (error) throw error;
  return data || [];
}

// Registers a DEO with the project default password.
export async function registerDeo(name) {
  if (!isSupabaseConfigured) {
    throw new Error("Supabase is not configured yet.");
  }

  const cleanName = normalizeName(name);
  if (!cleanName) {
    throw new Error("Name is required.");
  }

  const existing = await findUserByName(cleanName);
  if (existing) {
    throw new Error("This user already exists. Please log in instead.");
  }

  const password_hash = await hashPassword(DEFAULT_DEO_PASSWORD);
  const { data, error } = await supabase
    .from("users")
    .insert([{ name: cleanName, password_hash, role: "DEO" }])
    .select("*")
    .single();

  if (error) throw error;
  return data;
}

export async function removeDeo(deoId) {
  if (!isSupabaseConfigured) {
    throw new Error("Supabase is not configured yet.");
  }

  if (!deoId) throw new Error("Please select a DEO to remove.");

  const { error: recordsError } = await supabase
    .from("records")
    .update({ deo_id: null })
    .eq("deo_id", deoId);
  if (recordsError) throw recordsError;

  const { error: deoErrorsError } = await supabase
    .from("deo_errors")
    .update({ deo_id: null })
    .eq("deo_id", deoId);
  if (deoErrorsError) throw deoErrorsError;

  const { error } = await supabase
    .from("users")
    .delete()
    .eq("id", deoId)
    .eq("role", "DEO");

  if (error) throw error;
}

// Logs in fixed QC users or registered DEOs.
export async function loginUser(name, password) {
  const fixedQc = getFixedQcUser(name, password);
  if (fixedQc) {
    const dbUser = await findUserByName(fixedQc.name);
    return dbUser || { id: null, name: fixedQc.name, role: "QC" };
  }

  if (!isSupabaseConfigured) {
    throw new Error("Supabase is not configured. Registration and password login are unavailable.");
  }

  const user = await findUserByName(name);

  if (!user) {
    throw new Error("No DEO found with this name. Please register first.");
  }

  if (!(await passwordMatches(user.password_hash, password))) {
    throw new Error("Invalid name or password.");
  }

  return user;
}
