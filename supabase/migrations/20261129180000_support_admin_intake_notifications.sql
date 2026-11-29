BEGIN;

CREATE TABLE public.audionet_support_ticket_reads (
  reader_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  receipt uuid NOT NULL REFERENCES public.audionet_support_requests(receipt) ON DELETE CASCADE,
  PRIMARY KEY (reader_id, receipt)
);
CREATE INDEX audionet_support_ticket_reads_receipt ON public.audionet_support_ticket_reads(receipt);
ALTER TABLE public.audionet_support_ticket_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audionet_support_ticket_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.audionet_support_ticket_reads TO service_role;

CREATE OR REPLACE FUNCTION public.an_support_unread(p_user uuid, p_staff boolean)
RETURNS TABLE(receipt uuid, unread integer) LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF p_staff AND NOT EXISTS (SELECT 1 FROM public.audionet_staff
    WHERE user_id = p_user AND role IN ('owner','admin','support')) THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY
    SELECT pending.receipt, count(*)::integer
    FROM (
      SELECT ticket.receipt
      FROM public.audionet_support_requests ticket
      JOIN public.audionet_support_messages message ON message.receipt = ticket.receipt
      WHERE ((p_staff AND message.author = 'customer' AND (message.body <> '' OR message.created_at <> ticket.created_at))
        OR (NOT p_staff AND ticket.owner_id = p_user AND message.author = 'support'))
        AND NOT EXISTS (SELECT 1 FROM public.audionet_support_message_reads seen
          WHERE seen.reader_id = p_user AND seen.message_id = message.id)
      UNION ALL
      SELECT ticket.receipt
      FROM public.audionet_support_requests ticket
      WHERE p_staff AND ticket.status <> 'resolved'
        AND NOT EXISTS (SELECT 1 FROM public.audionet_support_ticket_reads seen
          WHERE seen.reader_id = p_user AND seen.receipt = ticket.receipt)
    ) pending
    GROUP BY pending.receipt;
END;
$$;

CREATE OR REPLACE FUNCTION public.an_support_mark_read(p_user uuid, p_staff boolean, p_receipt uuid, p_messages uuid[])
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_staff AND NOT EXISTS (SELECT 1 FROM public.audionet_staff
    WHERE user_id = p_user AND role IN ('owner','admin','support')) THEN
    RAISE insufficient_privilege;
  END IF;
  IF cardinality(p_messages) > 25 THEN RAISE invalid_parameter_value; END IF;

  IF p_staff THEN
    INSERT INTO public.audionet_support_ticket_reads(reader_id, receipt)
      SELECT p_user, ticket.receipt FROM public.audionet_support_requests ticket
      WHERE ticket.receipt = p_receipt
      ON CONFLICT DO NOTHING;
  END IF;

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

COMMIT;
