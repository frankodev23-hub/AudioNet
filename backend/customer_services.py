import asyncio
import base64
import binascii
import logging
import os
import re
import smtplib
import ssl
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from io import BytesIO
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, SecretStr, field_validator

from database import SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL, supabase
from storage import delete_audio


logger = logging.getLogger(__name__)
support_address = "support@audionet.site"
email_pattern = re.compile(r"[A-Za-z0-9_.+%!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}")
terminal_grace = timedelta(hours=6)
support_bearer = HTTPBearer(auto_error=False)
max_image_encoded = 750000
ticket_fields = "receipt,claim_number,kind,status,created_at,updated_at,details"


class SupportImages(BaseModel):
    images: list[str] = Field(default_factory=list, max_length=3)


class SupportRead(BaseModel):
    messages: list[UUID] = Field(max_length=25)


class SupportReply(SupportImages):
    body: str = Field(default="", max_length=4000)


def normalize_support_images(values):
    images = []
    for value in values:
        if len(value) > max_image_encoded:
            raise HTTPException(400, "invalid_images")
        try:
            raw = base64.b64decode(value, validate=True)
            with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as source:
                if source.width * source.height > 12_000_000:
                    raise ValueError("image dimensions exceed limit")
                image = ImageOps.exif_transpose(source).convert("RGB")
                image.thumbnail((1280, 1280))
                output = BytesIO()
                image.save(output, format="JPEG", quality=78, optimize=True)
            encoded = base64.b64encode(output.getvalue()).decode("ascii")
            if len(encoded) > max_image_encoded:
                raise ValueError("normalized image too large")
            images.append(encoded)
        except (ValueError, OSError, binascii.Error, UnidentifiedImageError, Image.DecompressionBombError):
            raise HTTPException(400, "invalid_images") from None
    return images


class AccountAction(BaseModel):
    action: Literal["deactivated", "reactivate", "deleting"]
    password: SecretStr


class SupportRequest(SupportImages):
    kind: Literal["support", "claim", "complaint"]
    name: str = Field(min_length=1, max_length=150)
    email: str = Field(min_length=3, max_length=254)
    subject: str = Field(min_length=1, max_length=150)
    description: str = Field(min_length=1, max_length=4000)
    phone: str = Field(default="", max_length=50)
    amount: str = Field(default="", max_length=50)
    request: str = Field(default="", max_length=2000)
    website: str = Field(default="", max_length=200)

    @field_validator("*", mode="before")
    @classmethod
    def trim_fields(cls, value):
        return value.strip() if isinstance(value, str) else value


def account_lifecycle(user_id):
    try:
        rows = supabase.table("audionet_account_lifecycle").select("state,receipt,requested_at").eq(
            "user_id", user_id
        ).limit(1).execute().data
    except Exception:
        logger.exception("Account lifecycle lookup failed")
        raise HTTPException(503, "Account status temporarily unavailable") from None
    return rows[0] if rows else {"state": "active"}


def public_lifecycle(row):
    if row["state"] != "deleting":
        return {"state": row["state"]}
    requested = datetime.fromisoformat(row["requested_at"])
    return {
        "state": "deleting",
        "receipt": row["receipt"],
        "requested_at": row["requested_at"],
        "target_at": (requested + timedelta(days=1)).isoformat(),
    }


def claim_provider():
    return {
        "name": "FRANKO QUEVEDO LLC",
        "address": "51 Delafield Ave, Lyndhurst, NJ 07071, USA",
        "email": support_address,
    }


def customer_services_enabled():
    return os.getenv("AUDIONET_CUSTOMER_SERVICES_WORKER", "").lower() == "true"


def mail_ready():
    return all(os.getenv(f"AUDIONET_SMTP_{setting}") for setting in ("HOST", "FROM", "USER", "PASSWORD"))


def send_email(recipient, subject, body, reply_to=None):
    message = EmailMessage()
    message["From"] = os.environ["AUDIONET_SMTP_FROM"]
    message["To"] = recipient
    message["Subject"] = subject
    if reply_to:
        message["Reply-To"] = reply_to
    message.set_content(body)
    with smtplib.SMTP(os.environ["AUDIONET_SMTP_HOST"], int(os.getenv("AUDIONET_SMTP_PORT", "587")), timeout=20) as client:
        client.starttls(context=ssl.create_default_context())
        client.login(os.environ["AUDIONET_SMTP_USER"], os.environ["AUDIONET_SMTP_PASSWORD"])
        client.send_message(message)


def deliver_support_request():
    rows = supabase.rpc("an_claim_support_delivery").execute().data
    if not rows:
        return False
    row = rows[0]
    details = row["details"]
    kind = {"support": "Soporte", "claim": "Reclamo", "complaint": "Queja"}[row["kind"]]
    title = f"AudioNet · {kind} · {row['claim_number'] or row['receipt']}"
    lines = [title, f"Referencia: {row['receipt']}", f"Fecha (UTC): {row['created_at']}", f"Correo: {row['email']}"]
    labels = {
        "name": "Nombre", "subject": "Servicio o asunto", "description": "Descripción",
        "document_type": "Tipo de documento", "document_number": "Número de documento",
        "address": "Domicilio", "phone": "Teléfono", "amount": "Monto y moneda",
        "request": "Pedido", "guardian": "Representante", "provider_name": "Proveedor",
        "provider_address": "Domicilio del proveedor", "provider_tax_id": "Identificación fiscal",
    }
    lines.extend(f"{label}: {details[key]}" for key, label in labels.items() if details.get(key))
    if row["kind"] != "support":
        lines.append("Observaciones del proveedor: pendiente de atención.")
    body = "\n\n".join(lines)
    if not row["support_sent"]:
        send_email(support_address, title, body, row["email"])
        supabase.table("audionet_support_requests").update({"support_sent": True}).eq("receipt", row["receipt"]).execute()
    if not row["customer_sent"]:
        send_email(row["email"], title, body, support_address)
        supabase.table("audionet_support_requests").update({"customer_sent": True}).eq("receipt", row["receipt"]).execute()
    return True


def cleanup_audio_and_data(entry):
    user_id = entry["user_id"]
    requested_at = datetime.fromisoformat(entry["requested_at"])
    if datetime.now(timezone.utc) < requested_at + terminal_grace:
        active = supabase.table("transcriptions").select("id").eq("user_id", user_id).eq(
            "status", "processing"
        ).limit(1).execute().data
        if active:
            return False

    offset = 0
    while True:
        rows = supabase.table("transcriptions").select("storage_key").eq("user_id", user_id).order(
            "id"
        ).range(offset, offset + 199).execute().data
        for key in {row["storage_key"] for row in rows if row["storage_key"]}:
            other_owners = supabase.table("transcriptions").select("id").eq("storage_key", key).neq(
                "user_id", user_id
            ).limit(1).execute().data
            if not other_owners:
                delete_audio(key)
        if len(rows) < 200:
            break
        offset += len(rows)

    supabase.rpc("an_purge_account_data", {"p_user": user_id}).execute()
    return True


async def process_account_cleanup(client):
    rows = await asyncio.to_thread(lambda: supabase.rpc("an_claim_account_cleanup").execute().data)
    if not rows:
        return False
    entry = rows[0]
    ready = await asyncio.to_thread(cleanup_audio_and_data, entry)
    if not ready:
        return True
    user_id = entry["user_id"]
    response = await client.delete(
        f"{SUPABASE_URL}/auth/v1/admin/users/{user_id}",
        headers={"apikey": SUPABASE_SERVICE_ROLE_KEY, "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}"},
    )
    if not response.is_success and response.status_code != 404:
        raise RuntimeError(f"Auth account cleanup failed ({response.status_code})")
    await asyncio.to_thread(lambda: supabase.rpc("an_complete_account_cleanup", {"p_user": user_id}).execute())
    return True


async def customer_services_loop(client):
    while True:
        processed = False
        try:
            processed = await process_account_cleanup(client)
        except Exception:
            logger.exception("Account cleanup attempt failed")
        try:
            if mail_ready():
                processed = await asyncio.to_thread(deliver_support_request) or processed
        except Exception:
            logger.exception("Support delivery attempt failed")
        await asyncio.sleep(1 if processed else 15)


def build_customer_services_router(get_account_subject, get_current_user, anon_key):
    router = APIRouter()

    @router.get("/account/lifecycle")
    async def account_status(response: Response, user: dict = Depends(get_account_subject)):
        response.headers["Cache-Control"] = "no-store"
        return public_lifecycle(await asyncio.to_thread(account_lifecycle, user["id"]))

    @router.post("/account/lifecycle")
    async def change_status(data: AccountAction, user: dict = Depends(get_account_subject)):
        if data.action == "deleting" and not customer_services_enabled():
            raise HTTPException(503, "deletion_unavailable")
        password = data.password.get_secret_value()
        if not user.get("email") or not password or len(password) > 1024:
            raise HTTPException(400, "invalid_password")
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                result = await client.post(
                    f"{SUPABASE_URL}/auth/v1/token?grant_type=password", headers={"apikey": anon_key},
                    json={"email": user["email"], "password": password},
                )
            if result.status_code == 429 or result.status_code >= 500:
                raise HTTPException(503, "try_again")
            if not result.is_success or (result.json().get("user") or {}).get("id") != user["id"]:
                raise HTTPException(400, "invalid_password")
            entry = await asyncio.to_thread(lambda: supabase.rpc("an_account_transition", {
                "p_user": user["id"], "p_action": data.action,
            }).execute().data)
            return public_lifecycle(entry)
        except HTTPException:
            raise
        except Exception as error:
            if getattr(error, "code", None) == "42501":
                raise HTTPException(403, "account_action_unavailable") from None
            logger.exception("Account lifecycle transition failed")
            raise HTTPException(503, "try_again") from None

    @router.get("/account/deletion-receipt/{receipt}")
    def deletion_receipt(receipt: UUID, response: Response):
        response.headers["Cache-Control"] = "no-store"
        value = str(receipt)
        completed = supabase.table("audionet_deletion_receipts").select(
            "requested_at,completed_at"
        ).eq("receipt", value).limit(1).execute().data
        if completed:
            return {"state": "completed", **completed[0]}
        pending = supabase.table("audionet_account_lifecycle").select(
            "state,receipt,requested_at"
        ).eq("receipt", value).eq("state", "deleting").limit(1).execute().data
        if pending:
            return public_lifecycle(pending[0])
        raise HTTPException(404, "receipt_not_found")

    @router.get("/support/config")
    def support_config():
        provider = claim_provider()
        return {"support": True, "book": True, "provider": provider}

    @router.post("/support/requests", status_code=201)
    async def submit_support(
        data: SupportRequest, credentials: HTTPAuthorizationCredentials | None = Depends(support_bearer)
    ):
        if data.website or not email_pattern.fullmatch(data.email):
            raise HTTPException(400, "invalid_details")
        user = None
        if credentials:
            user = await get_current_user(await get_account_subject(credentials))
            if data.email.casefold() != (user.get("email") or "").casefold():
                raise HTTPException(400, "account_email_required")
        elif data.images:
            raise HTTPException(403, "images_require_account")

        formal = data.kind != "support"
        if formal and not data.request:
            raise HTTPException(400, "invalid_details")
        details = data.model_dump(exclude={"email", "kind", "website", "images"})
        if formal:
            provider = claim_provider()
            details.update(provider_name=provider["name"], provider_address=provider["address"])
        images = await asyncio.to_thread(normalize_support_images, data.images)
        row = await asyncio.to_thread(lambda: supabase.rpc("an_create_support_ticket", {
            "p_user": user["id"] if user else None, "p_kind": data.kind,
            "p_email": data.email.casefold(), "p_details": details, "p_images": images,
        }).execute().data)
        if not row:
            raise HTTPException(429, "try_again")
        return row

    @router.get("/support/unread")
    def my_support_unread(response: Response, user: dict = Depends(get_current_user)):
        response.headers["Cache-Control"] = "no-store"
        return supabase.rpc("an_support_unread", {
            "p_user": user["id"], "p_staff": False,
        }).execute().data

    @router.post("/support/my-requests/{receipt}/read")
    def mark_support_read(receipt: UUID, data: SupportRead, user: dict = Depends(get_current_user)):
        supabase.rpc("an_support_mark_read", {
            "p_user": user["id"], "p_staff": False, "p_receipt": str(receipt),
            "p_messages": [str(message) for message in data.messages],
        }).execute()
        return {"ok": True}

    @router.get("/support/my-requests")
    def my_support_requests(response: Response, offset: int = Query(0, ge=0, le=100000),
                            user: dict = Depends(get_current_user)):
        response.headers["Cache-Control"] = "no-store"
        rows = supabase.table("audionet_support_requests").select(ticket_fields).eq(
            "owner_id", user["id"]
        ).order("updated_at", desc=True).order("receipt").range(offset, offset + 24).execute().data
        return rows

    @router.post("/support/my-requests/{receipt}/claim")
    def claim_request(receipt: UUID, user: dict = Depends(get_current_user)):
        claimed = supabase.rpc("an_claim_support_ticket", {
            "p_user": user["id"], "p_receipt": str(receipt),
        }).execute().data
        if not claimed:
            raise HTTPException(404, "receipt_not_found")
        return {"ok": True}

    @router.get("/support/my-requests/{receipt}")
    def my_support_request(receipt: UUID, response: Response, offset: int = Query(0, ge=0, le=100000),
                           user: dict = Depends(get_current_user)):
        response.headers["Cache-Control"] = "no-store"
        value = str(receipt)
        rows = supabase.table("audionet_support_requests").select(ticket_fields).eq(
            "owner_id", user["id"]
        ).eq("receipt", value).limit(1).execute().data
        if not rows:
            raise HTTPException(404, "receipt_not_found")
        messages = supabase.table("audionet_support_messages").select("id,author,body,image_count,created_at").eq(
            "receipt", value
        ).order("created_at", desc=True).order("id").range(offset, offset + 9).execute().data
        return {"ticket": rows[0], "messages": messages}

    @router.get("/support/my-requests/{receipt}/images/{message_id}")
    def support_message_images(receipt: UUID, message_id: UUID, response: Response,
                               user: dict = Depends(get_current_user)):
        response.headers["Cache-Control"] = "no-store"
        value = str(receipt)
        owned = supabase.table("audionet_support_requests").select("receipt").eq(
            "owner_id", user["id"]
        ).eq("receipt", value).limit(1).execute().data
        if not owned:
            raise HTTPException(404, "receipt_not_found")
        rows = supabase.table("audionet_support_messages").select("images").eq(
            "receipt", value
        ).eq("id", str(message_id)).limit(1).execute().data
        if not rows:
            raise HTTPException(404, "receipt_not_found")
        return rows[0]

    @router.post("/support/my-requests/{receipt}/messages", status_code=201)
    def reply_to_my_request(receipt: UUID, data: SupportReply, user: dict = Depends(get_current_user)):
        body = data.body.strip()
        if not body and not data.images:
            raise HTTPException(400, "invalid_details")
        ticket = supabase.rpc("an_customer_support_reply", {
            "p_user": user["id"], "p_receipt": str(receipt), "p_body": body,
            "p_images": normalize_support_images(data.images),
        }).execute().data
        if not ticket:
            raise HTTPException(404, "receipt_not_found")
        return {"ok": True}

    return router
