BEGIN;

ALTER TABLE public.transcriptions
    ADD COLUMN cancellation_available boolean NOT NULL DEFAULT false,
    ADD COLUMN cancel_requested_at timestamptz,
    ADD COLUMN cancelled_at timestamptz;
ALTER TABLE public.transcription_jobs
    ADD COLUMN checkpoint_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN cancel_requested_at timestamptz;

CREATE FUNCTION public.register_transcription_job(
    p_transcription_id uuid, p_user_id uuid, p_provider_job_id text, p_storage_key text, p_checkpoint_enabled boolean
) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    UPDATE public.transcriptions
       SET storage_key = p_storage_key, cancellation_available = p_checkpoint_enabled
     WHERE id = p_transcription_id AND user_id = p_user_id AND status = 'processing';
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    INSERT INTO public.transcription_jobs (transcription_id, provider_job_id, checkpoint_enabled)
    VALUES (p_transcription_id, p_provider_job_id, p_checkpoint_enabled);
    RETURN true;
END;
$$;

CREATE FUNCTION public.request_transcription_cancel(p_transcription_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE requested timestamptz;
BEGIN
    SELECT cancel_requested_at INTO requested FROM public.transcriptions
      WHERE id=p_transcription_id AND user_id=p_user_id AND status='processing'
        AND NOT is_deleted AND cancellation_available FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF requested IS NOT NULL THEN RETURN true; END IF;

    UPDATE public.transcription_jobs SET cancel_requested_at=now(), next_poll_at=now()
      WHERE transcription_id=p_transcription_id AND checkpoint_enabled;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE public.transcriptions SET cancel_requested_at=now() WHERE id=p_transcription_id;
    RETURN true;
END;
$$;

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

    IF v_transcription.cancel_requested_at IS NOT NULL
       AND COALESCE((p_result ->> 'cancelled')::boolean, false) THEN
        UPDATE public.transcriptions SET cancelled_at = now() WHERE id = p_transcription_id;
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

CREATE OR REPLACE FUNCTION public.consume_reserved_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    v_wallet text;
    v_seconds integer;
BEGIN
    SELECT wallet INTO v_wallet FROM public.credit_reservations
    WHERE transcription_id = NEW.transcription_id AND user_id = NEW.user_id;
    IF NOT FOUND THEN RETURN NEW; END IF;

    PERFORM 1 FROM public.credit_accounts
    WHERE user_id = NEW.user_id AND wallet = v_wallet FOR UPDATE;
    DELETE FROM public.credit_reservations
    WHERE transcription_id = NEW.transcription_id AND user_id = NEW.user_id AND wallet = v_wallet
    RETURNING seconds INTO v_seconds;
    IF NOT FOUND THEN RETURN NEW; END IF;

    IF EXISTS (SELECT 1 FROM public.transcriptions WHERE id = NEW.transcription_id AND cancelled_at IS NOT NULL) THEN
        v_seconds := LEAST(v_seconds, GREATEST(0, ceil(NEW.duration_seconds)));
    END IF;
    IF v_seconds = 0 THEN RETURN NEW; END IF;

    UPDATE public.credit_accounts SET balance_seconds = balance_seconds - v_seconds
    WHERE user_id = NEW.user_id AND wallet = v_wallet;
    INSERT INTO public.credit_movements(user_id, wallet, kind, reference, seconds, label)
    SELECT NEW.user_id, v_wallet, 'transcription', NEW.transcription_id::text, -v_seconds, filename
    FROM public.transcriptions WHERE id = NEW.transcription_id;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.request_transcription_cancel(uuid,uuid),
    public.register_transcription_job(uuid,uuid,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_transcription_cancel(uuid,uuid),
    public.register_transcription_job(uuid,uuid,text,text,boolean) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
