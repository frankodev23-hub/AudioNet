BEGIN;

CREATE TABLE public.welcome_credit_grants (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    granted_at timestamptz
);
ALTER TABLE public.welcome_credit_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.welcome_credit_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.welcome_credit_grants TO service_role;

CREATE FUNCTION public.grant_welcome_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.email IS NOT NULL THEN
        INSERT INTO public.welcome_credit_grants(user_id) VALUES (NEW.id)
        ON CONFLICT DO NOTHING;
    END IF;

    IF NEW.email_confirmed_at IS NOT NULL THEN
        UPDATE public.welcome_credit_grants SET granted_at = now()
        WHERE user_id = NEW.id AND granted_at IS NULL;

        IF FOUND THEN
            INSERT INTO public.credit_accounts(user_id, wallet, balance_seconds)
            VALUES (NEW.id, 'live', 600)
            ON CONFLICT (user_id, wallet) DO UPDATE
            SET balance_seconds = public.credit_accounts.balance_seconds + EXCLUDED.balance_seconds;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.grant_welcome_credit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER audionet_welcome_credit
AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.grant_welcome_credit();

ALTER TABLE public.transcriptions ADD COLUMN preview_limit_seconds integer
    CHECK (preview_limit_seconds > 0);

CREATE FUNCTION public.reserve_transcription_with_limit(
    p_user_id uuid, p_filename text, p_language text, p_seconds integer, p_wallet text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    balance bigint;
    reserved bigint;
    allowed integer;
    transcription uuid;
BEGIN
    IF p_seconds <= 0 THEN RETURN NULL; END IF;
    SELECT balance_seconds INTO balance FROM public.credit_accounts
    WHERE user_id = p_user_id AND wallet = p_wallet FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT COALESCE(SUM(seconds), 0) INTO reserved FROM public.credit_reservations
    WHERE user_id = p_user_id AND wallet = p_wallet;
    allowed := LEAST(p_seconds, balance - reserved);
    IF allowed <= 0 THEN RETURN NULL; END IF;

    transcription := public.reserve_transcription_credit(p_user_id, p_filename, p_language, allowed, p_wallet);
    IF transcription IS NULL THEN RETURN NULL; END IF;
    IF allowed < p_seconds THEN
        UPDATE public.transcriptions SET preview_limit_seconds = allowed WHERE id = transcription;
    END IF;
    RETURN jsonb_build_object('id', transcription, 'seconds', allowed);
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_transcription_with_limit(uuid, text, text, integer, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_transcription_with_limit(uuid, text, text, integer, text)
    TO service_role;

CREATE OR REPLACE FUNCTION public.finish_transcription_job(
    p_transcription_id uuid, p_claim_until timestamptz,
    p_result jsonb, p_segments jsonb, p_error text
) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    v_transcription public.transcriptions%ROWTYPE;
    v_result public.transcriptions%ROWTYPE;
BEGIN
    SELECT * INTO v_transcription
      FROM public.transcriptions
     WHERE id = p_transcription_id
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    DELETE FROM public.transcription_jobs
     WHERE transcription_id = p_transcription_id AND next_poll_at = p_claim_until;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_transcription.status <> 'processing' THEN
        RETURN false;
    END IF;

    IF p_error IS NOT NULL OR (
        v_transcription.preview_limit_seconds IS NOT NULL AND (
            (p_result ->> 'duration')::numeric > v_transcription.preview_limit_seconds
            OR EXISTS (
                SELECT 1 FROM jsonb_array_elements(p_segments) AS items(segment)
                WHERE (segment ->> 'end')::numeric > v_transcription.preview_limit_seconds
            )
        )
    ) THEN
        UPDATE public.transcriptions SET status = 'failed',
            error_message = COALESCE(p_error, 'Provider exceeded the reserved audio duration')
         WHERE id = p_transcription_id;
        RETURN true;
    END IF;

    SELECT * INTO v_result FROM jsonb_populate_record(NULL::public.transcriptions, p_result);

    INSERT INTO public.transcription_segments (transcription_id, segment_order, start_time, end_time, text, speaker)
    SELECT p_transcription_id, (position - 1)::integer,
           COALESCE((segment ->> 'start')::numeric, 0),
           COALESCE((segment ->> 'end')::numeric, 0),
           COALESCE(segment ->> 'text', ''),
           segment ->> 'speaker'
      FROM jsonb_array_elements(p_segments) WITH ORDINALITY AS item(segment, position);

    UPDATE public.transcriptions
       SET status = 'completed', error_message = NULL, completed_at = now(),
           language = COALESCE(v_result.language, v_transcription.language),
           transcript_text = v_result.transcript_text, duration = v_result.duration,
           paragraph_count = v_result.paragraph_count, word_count = v_result.word_count,
           processing_time_seconds = v_result.processing_time_seconds,
           character_count = v_result.character_count,
           character_count_no_whitespace = v_result.character_count_no_whitespace,
           segment_count = v_result.segment_count, processing_speed = v_result.processing_speed
     WHERE id = p_transcription_id;

    INSERT INTO public.usage_records (user_id, transcription_id, duration_seconds)
    VALUES (v_transcription.user_id, p_transcription_id, v_result.duration)
    ON CONFLICT (transcription_id) DO NOTHING;
    RETURN true;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
