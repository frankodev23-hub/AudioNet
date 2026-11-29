BEGIN;

CREATE TABLE public.audionet_support_message_reads (
  reader_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.audionet_support_messages(id) ON DELETE CASCADE,
  PRIMARY KEY (reader_id, message_id)
);
CREATE INDEX audionet_support_message_reads_message ON public.audionet_support_message_reads(message_id);
ALTER TABLE public.audionet_support_message_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audionet_support_message_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.audionet_support_message_reads TO service_role;

CREATE FUNCTION public.an_support_unread(p_user uuid, p_staff boolean)
RETURNS TABLE(receipt uuid, unread integer) LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF p_staff AND NOT EXISTS (SELECT 1 FROM public.audionet_staff
    WHERE user_id = p_user AND role IN ('owner','admin','support')) THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY
    SELECT ticket.receipt, count(*)::integer
    FROM public.audionet_support_requests ticket
    JOIN public.audionet_support_messages message ON message.receipt = ticket.receipt
    WHERE ((p_staff AND message.author = 'customer')
      OR (NOT p_staff AND ticket.owner_id = p_user AND message.author = 'support'))
      AND NOT EXISTS (SELECT 1 FROM public.audionet_support_message_reads seen
        WHERE seen.reader_id = p_user AND seen.message_id = message.id)
    GROUP BY ticket.receipt;
END;
$$;

CREATE FUNCTION public.an_support_mark_read(p_user uuid, p_staff boolean, p_receipt uuid, p_messages uuid[])
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_staff AND NOT EXISTS (SELECT 1 FROM public.audionet_staff
    WHERE user_id = p_user AND role IN ('owner','admin','support')) THEN
    RAISE insufficient_privilege;
  END IF;
  IF cardinality(p_messages) > 25 THEN RAISE invalid_parameter_value; END IF;

  INSERT INTO public.audionet_support_message_reads(reader_id, message_id)
    SELECT p_user, message.id
    FROM public.audionet_support_messages message
    JOIN public.audionet_support_requests ticket ON ticket.receipt = message.receipt
    WHERE ticket.receipt = p_receipt AND message.id = ANY(p_messages)
      AND ((p_staff AND message.author = 'customer')
        OR (NOT p_staff AND ticket.owner_id = p_user AND message.author = 'support'))
    ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.an_support_unread(uuid, boolean),
  public.an_support_mark_read(uuid, boolean, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.an_support_unread(uuid, boolean),
  public.an_support_mark_read(uuid, boolean, uuid, uuid[]) TO service_role;

COMMIT;
