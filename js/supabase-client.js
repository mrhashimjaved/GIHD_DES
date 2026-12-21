import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./supabase-config.js";

export const isSupabaseConfigured =
  SUPABASE_URL.includes(".supabase.co") &&
  !SUPABASE_URL.includes("YOUR_PROJECT") &&
  SUPABASE_ANON_KEY !== "YOUR_ANON_KEY";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  global: {
    fetch(input, init) {
      const headers = new Headers(init?.headers);
      const token = sessionStorage.getItem("des_session_token");
      if (token) headers.set("x-des-session", token);
      return fetch(input, { ...init, headers });
    },
  },
});
