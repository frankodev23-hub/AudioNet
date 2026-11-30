BEGIN;

CREATE TABLE public.audionet_refund_requests (
    movement_id bigint PRIMARY KEY REFERENCES public.credit_movements(id) ON DELETE CASCADE,
    receipt uuid UNIQUE REFERENCES public.audionet_support_requests(receipt) ON DELETE SET NULL,
    status text NOT NULL CHECK (status IN ('requested','in_review','pending','partial','completed','rejected','failed')),
    held_seconds bigint NOT NULL DEFAULT 0 CHECK (held_seconds >= 0),
    reversed_seconds bigint NOT NULL DEFAULT 0 CHECK (reversed_seconds >= 0),
    refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0)
);

CREATE TABLE public.audionet_square_refunds (
    wallet text NOT NULL,
    refund_id text NOT NULL,
    movement_id bigint NOT NULL REFERENCES public.credit_movements(id) ON DELETE CASCADE,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    status text NOT NULL CHECK (status IN ('PENDING','COMPLETED','REJECTED','FAILED')),
    PRIMARY KEY (wallet, refund_id)
);
CREATE INDEX audionet_square_refunds_movement_idx ON public.audionet_square_refunds(movement_id);

ALTER TABLE public.audionet_refund_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audionet_square_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audionet_refund_requests, public.audionet_square_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audionet_refund_requests TO service_role;

-- Legacy credit movements do not identify which top-up funded a transcription.
-- Count all later usage against this top-up before taking any unreserved seconds.
CREATE FUNCTION public.an_refund_available_seconds(p_movement bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT greatest(0, least(
      m.seconds - COALESCE(r.reversed_seconds, 0) - COALESCE(r.held_seconds, 0)
        - COALESCE((SELECT sum(-u.seconds) FROM public.credit_movements u
          WHERE u.user_id=m.user_id AND u.wallet=m.wallet AND u.kind='transcription' AND u.id>m.id), 0),
      a.balance_seconds - COALESCE((SELECT sum(res.seconds) FROM public.credit_reservations res
          WHERE res.user_id=m.user_id AND res.wallet=m.wallet), 0)
    ))::bigint
    FROM public.credit_movements m
    JOIN public.credit_accounts a ON a.user_id=m.user_id AND a.wallet=m.wallet
    LEFT JOIN public.audionet_refund_requests r ON r.movement_id=m.id
    WHERE m.id=p_movement
$$;

CREATE FUNCTION public.an_request_square_refund(p_user uuid, p_wallet text, p_movement bigint, p_email text)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE m public.credit_movements%ROWTYPE; r public.audionet_refund_requests%ROWTYPE;
    hold bigint; ticket uuid;
BEGIN
    SELECT * INTO m FROM public.credit_movements
    WHERE id=p_movement AND user_id=p_user AND wallet=p_wallet AND kind='square_' || p_wallet;
    IF NOT FOUND OR m.amount_cents <= 0 OR m.seconds <= 0 OR p_email IS NULL THEN RETURN NULL; END IF;

    PERFORM 1 FROM public.credit_accounts WHERE user_id=p_user AND wallet=p_wallet FOR UPDATE;
    SELECT * INTO r FROM public.audionet_refund_requests WHERE movement_id=m.id FOR UPDATE;
    IF FOUND THEN RETURN r.receipt; END IF;

    SELECT a.balance_seconds - COALESCE((
      SELECT sum(res.seconds) FROM public.credit_reservations res
      WHERE res.user_id=p_user AND res.wallet=p_wallet
    ),0) INTO hold FROM public.credit_accounts a WHERE a.user_id=p_user AND a.wallet=p_wallet;
    IF hold < m.seconds THEN RETURN NULL; END IF;
    hold := m.seconds;
    ticket := (public.an_create_support_ticket(p_user, 'support', p_email,
      jsonb_build_object('subject','Solicitud de reembolso de Square',
        'description',format('Recarga #%s | Referencia Square: %s | Entorno: %s | Importe: %s centavos USD | Segundos retenidos: %s de %s. Verifica el pago y gestiona el reembolso manualmente en Square.',
        m.id,m.reference,p_wallet,m.amount_cents,hold,m.seconds),
        'refund_movement_id',m.id), '[]'::jsonb)->>'receipt')::uuid;
    INSERT INTO public.audionet_refund_requests(movement_id,receipt,status,held_seconds)
      VALUES (m.id,ticket,'requested',hold);
    UPDATE public.credit_accounts SET balance_seconds=balance_seconds-hold
      WHERE user_id=p_user AND wallet=p_wallet;
    RETURN ticket;
END;
$$;

CREATE FUNCTION public.an_record_square_refund(
    p_wallet text, p_payment text, p_order text, p_refund text, p_status text, p_cents integer
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE m public.credit_movements%ROWTYPE; r public.audionet_refund_requests%ROWTYPE;
    total integer; pending boolean; target bigint; delta bigint; extra bigint; release bigint; next_status text;
BEGIN
    SELECT * INTO m FROM public.credit_movements
      WHERE wallet=p_wallet AND kind='square_' || p_wallet
        AND reference IN (p_payment,p_order)
      ORDER BY (reference=p_payment) DESC LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public.credit_accounts WHERE user_id=m.user_id AND wallet=m.wallet FOR UPDATE;
    INSERT INTO public.audionet_refund_requests(movement_id,status) VALUES (m.id,'pending') ON CONFLICT DO NOTHING;
    SELECT * INTO r FROM public.audionet_refund_requests WHERE movement_id=m.id FOR UPDATE;

    INSERT INTO public.audionet_square_refunds(wallet,refund_id,movement_id,amount_cents,status)
      VALUES(p_wallet,p_refund,m.id,p_cents,p_status)
      ON CONFLICT(wallet,refund_id) DO UPDATE SET status=EXCLUDED.status
      WHERE audionet_square_refunds.movement_id=m.id
        AND audionet_square_refunds.amount_cents=p_cents
        AND audionet_square_refunds.status='PENDING';
    IF NOT FOUND THEN RETURN true; END IF;

    SELECT LEAST(m.amount_cents, COALESCE(sum(amount_cents) FILTER (WHERE status='COMPLETED'),0)),
           COALESCE(bool_or(status='PENDING'),false)
      INTO total,pending FROM public.audionet_square_refunds WHERE movement_id=m.id;

    target := floor(m.seconds::numeric * total / m.amount_cents);
    delta := greatest(0,target-r.reversed_seconds);
    extra := least(greatest(0,delta-r.held_seconds),public.an_refund_available_seconds(m.id));
    release := CASE WHEN pending THEN 0 ELSE greatest(0,r.held_seconds-delta) END;
    next_status := CASE WHEN total=m.amount_cents THEN 'completed' WHEN pending THEN 'pending'
      WHEN total>0 THEN 'partial' WHEN p_status='REJECTED' THEN 'rejected' ELSE 'failed' END;

    UPDATE public.credit_accounts SET balance_seconds=balance_seconds-extra+release
      WHERE user_id=m.user_id AND wallet=m.wallet;
    UPDATE public.audionet_refund_requests
      SET status=next_status, refunded_cents=total, reversed_seconds=r.reversed_seconds+least(delta,r.held_seconds)+extra,
          held_seconds=greatest(0,r.held_seconds-delta)-release
      WHERE movement_id=m.id;

    IF r.receipt IS NOT NULL AND NOT pending THEN
      UPDATE public.audionet_support_requests SET status='resolved',updated_at=now() WHERE receipt=r.receipt;
    END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION public.an_staff_reject_square_refund(p_actor uuid,p_receipt uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE m public.credit_movements%ROWTYPE; r public.audionet_refund_requests%ROWTYPE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.audionet_staff WHERE user_id=p_actor AND role IN ('owner','admin')) THEN
      RAISE insufficient_privilege;
    END IF;

    SELECT movement.* INTO m FROM public.credit_movements movement
      JOIN public.audionet_refund_requests request ON request.movement_id=movement.id WHERE request.receipt=p_receipt;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public.credit_accounts WHERE user_id=m.user_id AND wallet=m.wallet FOR UPDATE;
    SELECT * INTO r FROM public.audionet_refund_requests WHERE movement_id=m.id FOR UPDATE;
    IF r.status NOT IN ('requested','in_review') THEN RETURN false; END IF;

    UPDATE public.credit_accounts SET balance_seconds=balance_seconds+r.held_seconds
      WHERE user_id=m.user_id AND wallet=m.wallet;
    UPDATE public.audionet_refund_requests SET status='rejected', held_seconds=0 WHERE movement_id=m.id;
    PERFORM public.an_staff_support_reply(p_actor,p_receipt,'La solicitud de reembolso fue rechazada. Se liberaron los minutos retenidos.','resolved');
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.an_refund_available_seconds(bigint),
 public.an_request_square_refund(uuid,text,bigint,text), public.an_record_square_refund(text,text,text,text,text,integer),
 public.an_staff_reject_square_refund(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.an_request_square_refund(uuid,text,bigint,text),
 public.an_record_square_refund(text,text,text,text,text,integer), public.an_staff_reject_square_refund(uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
