BEGIN;

CREATE TABLE public.audionet_account_lifecycle (
  user_id uuid PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('deactivated', 'deleting')),
  receipt uuid NOT NULL DEFAULT gen_random_uuid(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.audionet_deletion_receipts (
  receipt uuid PRIMARY KEY,
  requested_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE public.audionet_claim_number_seq;
CREATE TABLE public.audionet_support_requests (
  receipt uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('support', 'claim', 'complaint')),
  claim_number bigint UNIQUE,
  email text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  support_sent boolean NOT NULL DEFAULT false,
  customer_sent boolean NOT NULL DEFAULT false
);

CREATE INDEX audionet_account_cleanup_due ON public.audionet_account_lifecycle(next_attempt_at) WHERE state = 'deleting';
CREATE INDEX audionet_account_lifecycle_receipt ON public.audionet_account_lifecycle(receipt);
CREATE INDEX audionet_support_email_time ON public.audionet_support_requests(email, created_at);
CREATE INDEX audionet_support_created_at ON public.audionet_support_requests(created_at);
CREATE INDEX audionet_support_delivery_due ON public.audionet_support_requests(next_attempt_at)
  WHERE NOT (support_sent AND customer_sent);

ALTER TABLE public.audionet_account_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audionet_deletion_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audionet_support_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audionet_account_lifecycle, public.audionet_deletion_receipts,
  public.audionet_support_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.audionet_account_lifecycle, public.audionet_deletion_receipts,
  public.audionet_support_requests TO service_role;

CREATE FUNCTION public.an_account_transition(p_user uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE current_state public.audionet_account_lifecycle%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text, 411));
  IF EXISTS (SELECT 1 FROM public.audionet_staff WHERE user_id = p_user) THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT * INTO current_state FROM public.audionet_account_lifecycle WHERE user_id = p_user;
  IF current_state.state = 'deleting' THEN RETURN to_jsonb(current_state); END IF;
  IF p_action = 'reactivate' THEN
    DELETE FROM public.audionet_account_lifecycle WHERE user_id = p_user;
    RETURN jsonb_build_object('state', 'active');
  ELSIF p_action IN ('deactivated','deleting') THEN
    IF current_state.state = p_action THEN RETURN to_jsonb(current_state); END IF;
    INSERT INTO public.audionet_account_lifecycle(user_id, state, next_attempt_at)
      VALUES (p_user, p_action, now() + interval '15 minutes')
      ON CONFLICT (user_id) DO UPDATE SET state = excluded.state, receipt = gen_random_uuid(),
        requested_at = now(), next_attempt_at = excluded.next_attempt_at
      RETURNING * INTO current_state;
    RETURN to_jsonb(current_state);
  END IF;
  RAISE invalid_parameter_value;
END;
$$;

CREATE FUNCTION public.an_guard_account_upload()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.user_id::text, 411));
  IF EXISTS (SELECT 1 FROM public.audionet_account_lifecycle WHERE user_id = NEW.user_id) THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER an_guard_account_upload BEFORE INSERT ON public.transcriptions
  FOR EACH ROW EXECUTE FUNCTION public.an_guard_account_upload();

CREATE FUNCTION public.an_claim_account_cleanup()
RETURNS SETOF public.audionet_account_lifecycle LANGUAGE sql SET search_path = '' AS $$
  WITH due AS (
    SELECT user_id FROM public.audionet_account_lifecycle
    WHERE state = 'deleting' AND next_attempt_at <= now()
    ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.audionet_account_lifecycle AS entry SET next_attempt_at = now() + interval '10 minutes'
  FROM due WHERE entry.user_id = due.user_id RETURNING entry.*;
$$;

CREATE FUNCTION public.an_purge_account_data(p_user uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text, 411));
  IF NOT EXISTS (SELECT 1 FROM public.audionet_account_lifecycle WHERE user_id=p_user AND state='deleting')
    OR EXISTS (SELECT 1 FROM public.audionet_staff WHERE user_id=p_user) THEN
    RAISE insufficient_privilege;
  END IF;

  DELETE FROM public.usage_records WHERE user_id = p_user;
  DELETE FROM public.transcription_tag_links WHERE transcription_id IN (SELECT id FROM public.transcriptions WHERE user_id = p_user);
  DELETE FROM public.transcription_segments WHERE transcription_id IN (SELECT id FROM public.transcriptions WHERE user_id = p_user);
  DELETE FROM public.transcription_versions WHERE transcription_id IN (SELECT id FROM public.transcriptions WHERE user_id = p_user);
  DELETE FROM public.transcriptions WHERE user_id = p_user;
  DELETE FROM public.transcription_categories WHERE user_id = p_user;
  DELETE FROM public.transcription_folders WHERE user_id = p_user;
  DELETE FROM public.transcription_tags WHERE user_id = p_user;
  DELETE FROM public.audionet_user_profiles WHERE user_id = p_user;
  DELETE FROM public.profiles WHERE id = p_user;
  DELETE FROM public.audionet_customer_settings WHERE user_id = p_user;
  DELETE FROM public.credit_accounts WHERE user_id = p_user;

  IF to_regclass('public.audionet_square_orders') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.audionet_square_orders WHERE user_id = $1' USING p_user;
  END IF;
END;
$$;

CREATE FUNCTION public.an_complete_account_cleanup(p_user uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = p_user) THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO public.audionet_deletion_receipts(receipt, requested_at)
    SELECT receipt, requested_at FROM public.audionet_account_lifecycle WHERE user_id=p_user AND state='deleting'
    ON CONFLICT DO NOTHING;
  DELETE FROM public.audionet_account_lifecycle WHERE user_id=p_user AND state='deleting';
END;
$$;

CREATE FUNCTION public.an_submit_support(p_kind text, p_email text, p_details jsonb)
RETURNS SETOF public.audionet_support_requests LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(275728412);
  IF (SELECT count(*) FROM public.audionet_support_requests WHERE email = p_email AND created_at > now() - interval '1 hour') >= 4
    OR (SELECT count(*) FROM public.audionet_support_requests WHERE created_at > now() - interval '10 minutes') >= 60 THEN
    RETURN;
  END IF;
  RETURN QUERY INSERT INTO public.audionet_support_requests(kind,email,details,claim_number)
    VALUES (p_kind,p_email,p_details,CASE WHEN p_kind <> 'support' THEN nextval('public.audionet_claim_number_seq') END)
    RETURNING *;
END;
$$;

CREATE FUNCTION public.an_claim_support_delivery()
RETURNS SETOF public.audionet_support_requests LANGUAGE sql SET search_path = '' AS $$
  WITH due AS (
    SELECT receipt FROM public.audionet_support_requests
    WHERE NOT (support_sent AND customer_sent) AND next_attempt_at <= now()
    ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.audionet_support_requests AS entry SET next_attempt_at = now() + interval '2 minutes'
  FROM due WHERE entry.receipt = due.receipt RETURNING entry.*;
$$;

REVOKE ALL ON FUNCTION public.an_account_transition(uuid,text), public.an_claim_account_cleanup(),
  public.an_purge_account_data(uuid), public.an_complete_account_cleanup(uuid),
  public.an_guard_account_upload(), public.an_submit_support(text,text,jsonb), public.an_claim_support_delivery()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.an_account_transition(uuid,text), public.an_claim_account_cleanup(),
  public.an_purge_account_data(uuid), public.an_complete_account_cleanup(uuid),
  public.an_submit_support(text,text,jsonb), public.an_claim_support_delivery() TO service_role;
GRANT USAGE ON SEQUENCE public.audionet_claim_number_seq TO service_role;

COMMIT;
