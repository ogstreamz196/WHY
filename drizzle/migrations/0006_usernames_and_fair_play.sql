CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_username TEXT := NULLIF(btrim(NEW.raw_user_meta_data->>'username'), '');
BEGIN
  IF v_username IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_username)
  ) THEN
    v_username := NULL;
  END IF;
  INSERT INTO public.profiles (id, display_name, username)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
      v_username
    )
    ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.user_stats (user_id) VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.user_settings (user_id) VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

WITH candidates AS (
  SELECT DISTINCT ON (lower(btrim(u.raw_user_meta_data->>'username')))
         p.id, btrim(u.raw_user_meta_data->>'username') AS username
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
   WHERE p.username IS NULL
     AND NULLIF(btrim(u.raw_user_meta_data->>'username'), '') IS NOT NULL
   ORDER BY lower(btrim(u.raw_user_meta_data->>'username')), u.created_at
)
UPDATE public.profiles p
   SET username = c.username
  FROM candidates c
 WHERE p.id = c.id
   AND NOT EXISTS (
     SELECT 1 FROM public.profiles o WHERE lower(o.username) = lower(c.username)
   );

DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_key
    ON public.profiles (lower(username));
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'profiles_username_lower_key not created: usernames clash ignoring case';
END;
$$;

CREATE OR REPLACE FUNCTION public.keep_profile_username()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.username := NULL;
    ELSIF NEW.username IS DISTINCT FROM OLD.username THEN
      NEW.username := OLD.username;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.keep_profile_username() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS keep_profile_username ON public.profiles;
CREATE TRIGGER keep_profile_username
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.keep_profile_username();

-- First discoveries
CREATE TABLE IF NOT EXISTS public.first_discoveries (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fact_id uuid NOT NULL REFERENCES public.facts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, fact_id)
);
REVOKE ALL ON public.first_discoveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.first_discoveries TO service_role;
ALTER TABLE public.first_discoveries ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS first_discoveries_user_time_idx
  ON public.first_discoveries (user_id, created_at DESC);

INSERT INTO public.first_discoveries (user_id, fact_id, created_at)
SELECT d.user_id, d.fact_id, min(d.seen_at)
  FROM public.discoveries d
 GROUP BY d.user_id, d.fact_id
ON CONFLICT (user_id, fact_id) DO NOTHING;

DROP POLICY IF EXISTS "Users insert own discoveries" ON public.discoveries;
REVOKE INSERT, UPDATE, DELETE ON public.discoveries FROM anon, authenticated;

-- Quiz question serve times
CREATE TABLE IF NOT EXISTS public.quiz_question_serves (
  session_id uuid NOT NULL REFERENCES public.quiz_sessions(id) ON DELETE CASCADE,
  fact_id uuid NOT NULL,
  served_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, fact_id)
);
REVOKE ALL ON public.quiz_question_serves FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.quiz_question_serves TO service_role;
ALTER TABLE public.quiz_question_serves ENABLE ROW LEVEL SECURITY;

-- Guard avatar_id / status_message
CREATE OR REPLACE FUNCTION public.guard_profile_server_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.avatar_id := 'avatar-sprout';
      NEW.status_message := NULL;
    ELSE
      NEW.avatar_id := OLD.avatar_id;
      NEW.status_message := OLD.status_message;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_profile_server_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_profile_server_fields ON public.profiles;
CREATE TRIGGER guard_profile_server_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_server_fields();

-- Atomic chain-layer claim
CREATE OR REPLACE FUNCTION public.claim_chain_layer_reward(
  _user uuid,
  _reward uuid,
  _daily_cap integer,
  _min_read_ms integer,
  _ttl_ms integer
)
RETURNS TABLE (out_status text, out_claimed_today integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  claimed_today integer;
  updated integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('chain_layer_reward:' || _user::text, 0));

  SELECT count(*) INTO claimed_today
    FROM public.chain_layer_rewards r
   WHERE r.user_id = _user
     AND r.claimed_at >= day_start;

  IF claimed_today >= _daily_cap THEN
    RETURN QUERY SELECT 'daily_cap'::text, claimed_today;
    RETURN;
  END IF;

  UPDATE public.chain_layer_rewards r
     SET claimed_at = now()
   WHERE r.id = _reward
     AND r.user_id = _user
     AND r.claimed_at IS NULL
     AND r.issued_at <= now() - make_interval(secs => _min_read_ms / 1000.0)
     AND r.issued_at >= now() - make_interval(secs => _ttl_ms / 1000.0);
  GET DIAGNOSTICS updated = ROW_COUNT;

  IF updated = 0 THEN
    RETURN QUERY SELECT 'invalid'::text, claimed_today;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'ok'::text, claimed_today + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_chain_layer_reward(uuid, uuid, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_chain_layer_reward(uuid, uuid, integer, integer, integer)
  TO service_role;