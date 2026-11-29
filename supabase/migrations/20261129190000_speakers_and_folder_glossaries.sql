BEGIN;

ALTER TABLE public.transcription_folders
    ADD COLUMN glossary text[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT transcription_folders_glossary_limit CHECK (cardinality(glossary) <= 30);

ALTER TABLE public.transcription_segments
    ADD COLUMN speaker text,
    ADD COLUMN speaker_name text;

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

    IF p_error IS NOT NULL THEN
        UPDATE public.transcriptions SET status = 'failed', error_message = p_error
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

COMMIT;
