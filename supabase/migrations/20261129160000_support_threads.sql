BEGIN;

ALTER TABLE public.audionet_support_requests
  ADD COLUMN owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','in_progress','waiting_customer','resolved')),
  ADD COLUMN updated_at timestamptz;
UPDATE public.audionet_support_requests SET updated_at = created_at;
ALTER TABLE public.audionet_support_requests ALTER COLUMN updated_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET NOT NULL;
CREATE INDEX audionet_support_owner_updated ON public.audionet_support_requests(owner_id, updated_at DESC);
CREATE INDEX audionet_support_status_updated ON public.audionet_support_requests(status, updated_at DESC);

CREATE TABLE public.audionet_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt uuid NOT NULL REFERENCES public.audionet_support_requests(receipt) ON DELETE CASCADE,
  staff_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author text NOT NULL CHECK (author IN ('customer','support')),
  body text NOT NULL CHECK (char_length(body) <= 4000),
  images jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(images) = 'array' AND jsonb_array_length(images) <= 3),
  image_count integer GENERATED ALWAYS AS (jsonb_array_length(images)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audionet_support_messages_thread ON public.audionet_support_messages(receipt, created_at, id);
ALTER TABLE public.audionet_support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audionet_support_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.audionet_support_messages TO service_role;

CREATE FUNCTION public.an_create_support_ticket(
  p_user uuid, p_kind text, p_email text, p_details jsonb, p_images jsonb
)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE ticket public.audionet_support_requests%ROWTYPE;
BEGIN
  SELECT * INTO ticket FROM public.an_submit_support(p_kind, p_email, p_details);
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_user IS NOT NULL THEN
    UPDATE public.audionet_support_requests SET owner_id = p_user WHERE receipt = ticket.receipt;
  END IF;
  IF jsonb_array_length(p_images) > 0 THEN
    INSERT INTO public.audionet_support_messages(receipt,author,body,images)
      VALUES(ticket.receipt,'customer','',p_images);
  END IF;
  RETURN jsonb_build_object('receipt',ticket.receipt,'claim_number',ticket.claim_number,'created_at',ticket.created_at);
END;
$$;

-- Historical and guest tickets require the receipt and the verified mailbox.
CREATE FUNCTION public.an_claim_support_ticket(p_user uuid, p_receipt uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.audionet_support_requests AS ticket SET owner_id = p_user
    FROM auth.users AS account
   WHERE ticket.receipt = p_receipt AND (ticket.owner_id IS NULL OR ticket.owner_id = p_user)
     AND account.id = p_user AND account.email_confirmed_at IS NOT NULL
     AND lower(account.email) = lower(ticket.email);
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.an_customer_support_reply(p_user uuid, p_receipt uuid, p_body text, p_images jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.audionet_support_requests SET updated_at = now(),
    status = CASE WHEN status IN ('waiting_customer','resolved') THEN 'open' ELSE status END
    WHERE receipt = p_receipt AND owner_id = p_user;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audionet_support_messages(receipt,author,body,images)
    VALUES(p_receipt,'customer',p_body,p_images);
  RETURN true;
END;
$$;

CREATE FUNCTION public.an_staff_support_reply(p_actor uuid, p_receipt uuid, p_body text, p_status text)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.audionet_staff
     WHERE user_id = p_actor AND role IN ('owner','admin','support')) THEN
    RAISE insufficient_privilege;
  END IF;
  UPDATE public.audionet_support_requests SET updated_at = now(), status = p_status WHERE receipt = p_receipt;
  IF NOT FOUND THEN RETURN false; END IF;
  IF char_length(p_body) > 0 THEN
    INSERT INTO public.audionet_support_messages(receipt,author,body,staff_id) VALUES(p_receipt,'support',p_body,p_actor);
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.an_create_support_ticket(uuid,text,text,jsonb,jsonb),
  public.an_claim_support_ticket(uuid,uuid), public.an_customer_support_reply(uuid,uuid,text,jsonb),
  public.an_staff_support_reply(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.an_create_support_ticket(uuid,text,text,jsonb,jsonb),
  public.an_claim_support_ticket(uuid,uuid), public.an_customer_support_reply(uuid,uuid,text,jsonb),
  public.an_staff_support_reply(uuid,uuid,text,text) TO service_role;

COMMIT;
