import asyncio
import base64
import binascii
import logging
import math
import os
import re
import tempfile
import time

import httpx

import credits
from customer_services import (
    account_lifecycle,
    build_customer_services_router,
    customer_services_enabled,
    customer_services_loop,
)

from pathlib import Path
from typing import Literal
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from io import BytesIO
from urllib.parse import quote
from uuid import UUID

from dotenv import load_dotenv

from fastapi import (
    FastAPI,
    UploadFile,
    File,
    HTTPException,
    Query,
    Depends,
    Response,
)

from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from pydantic import BaseModel, Field, SecretStr, field_validator

from exports import generate_txt, generate_docx, generate_pdf

from storage import (
    upload_audio,
    create_audio_key,
    generate_download_url,
    generate_checkpoint_upload_url,
    transcription_checkpoint_key,
    delete_audio
)

from database import (
    supabase,
    create_transcription,
    complete_transcription,
    fail_transcription,
    record_usage,
    register_transcription_job,
    claim_transcription_jobs,
    finish_transcription_job,
    get_user_usage,
    save_segments,
    get_transcriptions,
    get_transcription,
    delete_transcription,
    update_transcription_text,
    rename_transcription_speaker,

    # Carpetas
    create_folder,
    get_folders,
    update_folder,
    delete_folder,
    move_transcription_to_folder,
    get_folder_transcriptions,

    # Categorías
    create_category,
    get_categories,
    update_category,
    delete_category,
    set_transcription_category,

    # Etiquetas
    create_tag,
    get_tags,
    update_tag,
    delete_tag,
    add_tag_to_transcription,
    remove_tag_from_transcription,

    # Duplicación
    duplicate_transcription,

    # Versiones
    get_transcription_versions,
    get_transcription_version,
    restore_transcription_version,
    compare_transcription_versions,

    # Papelera
    get_deleted_transcriptions,
    restore_transcription,
    permanently_delete_transcription,
    empty_trash
)


# =====================================================
# CONFIGURACIÓN
# =====================================================

load_dotenv(Path(__file__).parent / ".env")

CANCELLABLE_JOBS_ENABLED = os.getenv("AUDIONET_CANCELLABLE_JOBS", "false").lower() == "true"
ASYNC_JOBS_ENABLED = os.getenv("AUDIONET_ASYNC_JOBS", "false").lower() == "true"


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(timeout=12) as client:
        tasks = []
        if customer_services_enabled():
            tasks.append(asyncio.create_task(customer_services_loop(client)))
        if ASYNC_JOBS_ENABLED:
            tasks.append(asyncio.create_task(poll_transcription_jobs(client)))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(
    title="AudioNet API",
    description="Plataforma de transcripción de audio",
    version="1.5.0",
    lifespan=lifespan,
)

logger = logging.getLogger(__name__)

DEFAULT_CORS_ORIGINS = (
    "http://localhost:3200,http://127.0.0.1:3200,"
    "http://localhost:3000,http://127.0.0.1:3000,"
    "https://musical-flan-ee1cd7.netlify.app"
)
CORS_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", DEFAULT_CORS_ORIGINS).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_AUDIO_BYTES = int(os.getenv("MAX_AUDIO_BYTES", str(512 * 1024 * 1024)))
if MAX_AUDIO_BYTES <= 0:
    raise RuntimeError("MAX_AUDIO_BYTES must be a positive integer")


ALLOWED_EXTENSIONS = {
    ".mp3",
    ".wav",
    ".m4a",
    ".flac",
    ".ogg",
    ".mp4"
}

RUNPOD_API_KEY = os.getenv("RUNPOD_API_KEY")
RUNPOD_ENDPOINT_ID = os.getenv("RUNPOD_ENDPOINT_ID")

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY")

RUNPOD_BASE_URL = (
    f"https://api.runpod.ai/v2/{RUNPOD_ENDPOINT_ID}"
)

security = HTTPBearer(auto_error=False)


# =====================================================
# MODELOS
# =====================================================

class LoginRequest(BaseModel):
    email: str
    password: str


class ChangePasswordRequest(BaseModel):
    current_password: SecretStr
    new_password: SecretStr


class RegisterRequest(BaseModel):
    full_name: str
    email: str
    password: str


class TranscriptionUpdate(BaseModel):
    transcript_text: str


class FolderGlossary(BaseModel):
    glossary: list[str] | None = Field(default=None, max_length=30)

    @field_validator("glossary")
    @classmethod
    def validate_glossary(cls, terms):
        if terms is None:
            return None
        cleaned = list(dict.fromkeys(term.strip() for term in terms if term.strip()))
        if any(len(term) > 60 or "\n" in term or "\r" in term for term in cleaned):
            raise ValueError("Each glossary term must be a single line of up to 60 characters")
        return cleaned


class FolderCreate(FolderGlossary):
    name: str
    description: str | None = None
    color: str = Field(default="#64748b", pattern=r"^#[0-9A-Fa-f]{6}$")


class FolderUpdate(FolderGlossary):
    name: str
    description: str | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")


class CategoryCreate(BaseModel):
    name: str
    color: str = "#64748b"


class CategoryUpdate(BaseModel):
    name: str
    color: str = "#64748b"


class TagCreate(BaseModel):
    name: str
    color: str = "#64748b"


class TagUpdate(BaseModel):
    name: str
    color: str = "#64748b"


class MoveFolderRequest(BaseModel):
    folder_id: str | None = None


class SetCategoryRequest(BaseModel):
    category_id: str | None = None


class AddTagRequest(BaseModel):
    tag_id: str


class DuplicateRequest(BaseModel):
    title: str | None = None


class RestoreVersionRequest(BaseModel):
    version_id: str


class CompareVersionsRequest(BaseModel):
    version_a_id: str
    version_b_id: str


class ExportOptions(BaseModel):
    format: str
    locale: Literal["es", "en"] = "es"
    document_type: str = "standard"

    title: str = "Transcripción"
    header: str = ""
    subtitle: str = ""
    author: str = ""

    include_date: bool = True
    include_audio_info: bool = True
    include_timestamps: bool = False
    include_speakers: bool = False
    include_page_numbers: bool = True

    # Información judicial
    country: str = ""
    jurisdiction: str = ""
    court: str = ""
    case_number: str = ""
    proceeding_type: str = ""
    parties: str = ""
    judge: str = ""
    prosecutor: str = ""
    attorneys: str = ""
    clerk: str = ""
    hearing_date: str = ""
    hearing_location: str = ""
    hearing_number: str = ""
    transcriber: str = ""

    participants: list[str] = Field(default_factory=list)
    include_line_numbers: bool = False
    include_participant_index: bool = False


# =====================================================
# AUTENTICACIÓN
# =====================================================

async def get_account_subject(
    credentials: HTTPAuthorizationCredentials = Depends(security)
):
    if not credentials:
        raise HTTPException(
            status_code=401,
            detail="Authentication required"
        )

    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(
            status_code=500,
            detail="Supabase authentication is not configured"
        )

    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {credentials.credentials}"
    }

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(
                f"{SUPABASE_URL}/auth/v1/user",
                headers=headers
            )

            if response.status_code >= 500 or response.status_code == 429:
                raise HTTPException(
                    status_code=503,
                    detail="Authentication service unavailable"
                )

            if response.status_code != 200:
                raise HTTPException(
                    status_code=401,
                    detail="Invalid or expired session"
                )

            user = response.json()

            if not user.get("id"):
                raise HTTPException(
                    status_code=401,
                    detail="Invalid user session"
                )

            try:
                blocked = await asyncio.to_thread(
                    lambda: supabase.rpc(
                        "an_customer_blocked", {"p_target": user["id"]}
                    ).execute().data
                )
            except Exception as error:
                raise HTTPException(
                    status_code=503, detail="Account status temporarily unavailable"
                ) from error

            if blocked is not False:
                raise HTTPException(status_code=403, detail="AudioNet account blocked")

            return user

    except HTTPException:
        raise

    except httpx.HTTPError:
        raise HTTPException(
            status_code=503,
            detail="Authentication service unavailable"
        )


async def get_current_user(user: dict = Depends(get_account_subject)):
    lifecycle = await asyncio.to_thread(account_lifecycle, user["id"])
    if lifecycle["state"] != "active":
        raise HTTPException(403, "AudioNet account inactive")
    return user


app.include_router(build_customer_services_router(get_account_subject, get_current_user, SUPABASE_ANON_KEY))


# =====================================================
# AUTENTICACIÓN - ENDPOINTS
# =====================================================

@app.post("/auth/login")
async def login(data: LoginRequest):

    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(
            status_code=500,
            detail="Supabase authentication is not configured"
        )

    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Content-Type": "application/json"
    }

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
                headers=headers,
                json={
                    "email": data.email,
                    "password": data.password
                }
            )

            if response.status_code != 200:
                raise HTTPException(
                    status_code=401,
                    detail="Invalid email or password"
                )

            session = response.json()
            if session.get("user", {}).get("id"):
                lifecycle = await asyncio.to_thread(account_lifecycle, session["user"]["id"])
                session["account_state"] = lifecycle["state"]
            return session

    except HTTPException:
        raise

    except httpx.HTTPError:
        raise HTTPException(
            status_code=503,
            detail="Authentication service unavailable"
        )


@app.post("/auth/change-password")
async def change_password(data: ChangePasswordRequest, user: dict = Depends(get_current_user)):
    current = data.current_password.get_secret_value()
    new = data.new_password.get_secret_value()
    if not current or len(current) > 1024 or not new.strip() or len(new.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Revisa la contraseña actual y la nueva.")
    if current == new:
        raise HTTPException(status_code=400, detail="La contraseña nueva debe ser diferente.")
    if not user.get("email"):
        raise HTTPException(status_code=400, detail="La cuenta necesita un correo para cambiar la contraseña.")

    headers = {"apikey": SUPABASE_ANON_KEY}
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            login_response = await client.post(
                f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
                headers=headers,
                json={"email": user["email"], "password": current},
            )
            if login_response.status_code == 429:
                raise HTTPException(status_code=429, detail="Demasiados intentos. Inténtalo más tarde.")
            if login_response.status_code >= 500:
                raise HTTPException(status_code=503, detail="El servicio de autenticación no está disponible.")
            if not login_response.is_success:
                raise HTTPException(status_code=400, detail="La contraseña actual es incorrecta.")

            session = login_response.json()
            if (session.get("user") or {}).get("id") != user["id"] or not session.get("access_token"):
                raise HTTPException(status_code=503, detail="No se pudo verificar la sesión.")

            updated = await client.put(
                f"{SUPABASE_URL}/auth/v1/user",
                headers={**headers, "Authorization": f"Bearer {session['access_token']}"},
                json={"password": new},
            )
            if updated.status_code == 429:
                raise HTTPException(status_code=429, detail="Demasiados intentos. Inténtalo más tarde.")
            if updated.status_code in (400, 422):
                raise HTTPException(status_code=400, detail="La contraseña nueva no cumple los requisitos de seguridad.")
            if not updated.is_success:
                raise HTTPException(status_code=503, detail="No se pudo cambiar la contraseña.")
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=503, detail="El servicio de autenticación no está disponible.") from None

    return Response(status_code=204)


@app.post("/auth/register")
async def register(data: RegisterRequest):

    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(
            status_code=500,
            detail="Supabase authentication is not configured"
        )

    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Content-Type": "application/json"
    }

    payload = {
        "email": data.email.strip().lower(),
        "password": data.password,
        "data": {
            "full_name": data.full_name.strip()
        }
    }

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                f"{SUPABASE_URL}/auth/v1/signup",
                headers=headers,
                json=payload
            )

            if response.status_code not in (200, 201):
                raise HTTPException(
                    status_code=400,
                    detail="No se pudo crear la cuenta. Verifica los datos."
                )

            result = response.json()

            return {
                "message": "Cuenta creada. Revisa tu correo para verificarla.",
                "user": result.get("user")
            }

    except HTTPException:
        raise

    except httpx.HTTPError:
        raise HTTPException(
            status_code=503,
            detail="Authentication service unavailable"
        )


app.include_router(credits.build_credits_router(get_current_user))


@app.get("/auth/me")
async def get_me(
    current_user: dict = Depends(get_current_user)
):
    return {
        "id": current_user["id"],
        "email": current_user.get("email")
    }


class UserPreferencesUpdate(BaseModel):
    locale: Literal["es", "en"] | None = None
    theme: Literal["light", "dark"] | None = None


@app.get("/auth/preferences")
async def get_preferences(response: Response, user: dict = Depends(get_account_subject)):
    response.headers["Cache-Control"] = "no-store"
    metadata = user.get("user_metadata") or {}
    locale = metadata.get("audionet_locale")
    theme = metadata.get("audionet_theme")
    return {
        "locale": locale if locale in ("es", "en") else None,
        "theme": theme if theme in ("light", "dark") else None,
    }


@app.put("/auth/preferences")
async def save_preferences(
    data: UserPreferencesUpdate,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    user: dict = Depends(get_current_user),
):
    preferences = data.model_dump(exclude_none=True)
    if not preferences:
        raise HTTPException(status_code=400, detail="Selecciona una preferencia.")
    metadata = user.get("user_metadata") or {}
    changes = {f"audionet_{key}": value for key, value in preferences.items() if metadata.get(f"audionet_{key}") != value}
    if changes:
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                updated = await client.put(
                    f"{SUPABASE_URL}/auth/v1/user",
                    headers={"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {credentials.credentials}"},
                    json={"data": changes},
                )
            if updated.status_code in (401, 403):
                raise HTTPException(status_code=401, detail="Sesión expirada")
            if not updated.is_success:
                raise HTTPException(status_code=503, detail="No se pudo guardar la preferencia.")
        except httpx.HTTPError:
            raise HTTPException(status_code=503, detail="No se pudo guardar la preferencia.") from None
    return preferences


class UserProfileUpdate(BaseModel):
    full_name: str = Field(min_length=1, max_length=100)
    phone: str = Field(default="", max_length=40)
    address: str = Field(default="", max_length=300)
    avatar: str = Field(default="", max_length=174787)

    @field_validator("full_name", "phone", "address", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("avatar")
    @classmethod
    def validate_avatar(cls, value: str) -> str:
        if not value:
            return value

        prefix = "data:image/jpeg;base64,"
        if value.startswith(prefix):
            try:
                photo = base64.b64decode(value[len(prefix):], validate=True)
                if len(photo) <= 128 * 1024 and photo.startswith(b"\xff\xd8\xff") and photo.endswith(b"\xff\xd9"):
                    return value
            except (ValueError, binascii.Error):
                pass
        raise ValueError("La fotografía debe ser un JPEG de hasta 128 KB.")


@app.get("/auth/profile")
def get_profile(response: Response, current_user: dict = Depends(get_current_user)):
    response.headers["Cache-Control"] = "no-store"
    try:
        rows = (
            supabase.table("audionet_user_profiles")
            .select("full_name,phone,address,avatar")
            .eq("user_id", current_user["id"])
            .limit(1)
            .execute()
            .data
        )
    except Exception:
        raise HTTPException(status_code=503, detail="No se pudo cargar el perfil.") from None

    metadata = current_user.get("user_metadata") or {}
    name = metadata.get("full_name")
    profile = rows[0] if rows else {
        "full_name": name.strip()[:100] if isinstance(name, str) else "",
        "phone": "",
        "address": "",
        "avatar": "",
    }
    return {**profile, "email": current_user.get("email")}


@app.put("/auth/profile")
def update_profile(data: UserProfileUpdate, response: Response, current_user: dict = Depends(get_current_user)):
    response.headers["Cache-Control"] = "no-store"
    profile = data.model_dump()
    try:
        supabase.table("audionet_user_profiles").upsert(
            {**profile, "user_id": current_user["id"]},
            on_conflict="user_id",
        ).execute()
    except Exception:
        raise HTTPException(status_code=503, detail="No se pudo guardar el perfil.") from None
    return {**profile, "email": current_user.get("email")}


@app.get("/usage/me")
def my_usage(
    current_user: dict = Depends(get_current_user)
):
    try:
        return get_user_usage(current_user["id"])

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Usage retrieval error"
        )


# =====================================================
# GENERAL
# =====================================================

@app.get("/")
def home():
    return {
        "application": "AudioNet",
        "status": "online",
        "version": app.version
    }


@app.get("/health")
def health():
    return {"status": "healthy"}


# =====================================================
# RUNPOD
# =====================================================

def runpod_headers():
    if not RUNPOD_API_KEY or not RUNPOD_ENDPOINT_ID:
        raise HTTPException(status_code=500, detail="Missing Runpod credentials")
    return {"Authorization": f"Bearer {RUNPOD_API_KEY}"}


async def submit_runpod_job(client, audio_url, language, glossary, identify_speakers, preview_limit=None, checkpoint_url=None):
    response = await client.post(
        f"{RUNPOD_BASE_URL}/run",
        json={"input": {"audio_url": audio_url, "language": language,
                        "glossary": glossary, "identify_speakers": identify_speakers,
                        "preview_limit_seconds": preview_limit, "checkpoint_upload_url": checkpoint_url}},
        headers=runpod_headers(),
    )
    response.raise_for_status()
    job_id = response.json()["id"]
    if not isinstance(job_id, str) or not job_id:
        raise ValueError("Missing Runpod job ID")
    return job_id


async def execute_transcription(audio_url: str, language: str, glossary, identify_speakers):
    async with httpx.AsyncClient(timeout=60) as client:
        job_id = await submit_runpod_job(client, audio_url, language, glossary, identify_speakers)

        for _ in range(1800):

            await asyncio.sleep(2)

            status_response = await client.get(
                f"{RUNPOD_BASE_URL}/status/{quote(job_id, safe='')}",
                headers=runpod_headers()
            )

            status_response.raise_for_status()

            result = status_response.json()
            status = result.get("status")

            if status == "COMPLETED":
                return result.get("output", {})

            if status in {
                "FAILED",
                "CANCELLED",
                "TIMED_OUT"
            }:
                logger.warning("RunPod job %s ended with status %s", job_id, status)
                raise HTTPException(
                    status_code=502,
                    detail="Transcription provider could not process the audio"
                )

        raise HTTPException(
            status_code=504,
            detail="Transcription timeout"
        )


# =====================================================
# SUBIR Y TRANSCRIBIR
# =====================================================

def transcription_result(output, processing_time):
    if not isinstance(output, dict) or output.get("error"):
        raise ValueError("Transcription provider returned an error")
    segments = output.get("segments") or []
    transcript_text = output.get("text") or ""
    if not transcript_text.strip() and segments:
        segment_texts = ((segment.get("text") or "").strip() for segment in segments)
        transcript_text = " ".join(text for text in segment_texts if text)
    audio_duration = float(output.get("duration") or 0)
    if not math.isfinite(audio_duration) or audio_duration < 0:
        raise ValueError("Invalid audio duration")

    report = {
        "processing_time_seconds": round(processing_time, 3),
        "character_count": len(transcript_text),
        "character_count_no_whitespace": len("".join(transcript_text.split())),
        "word_count": len(transcript_text.split()),
        "paragraph_count": sum(bool(paragraph.strip()) for paragraph in re.split(r"\n\s*\n", transcript_text)),
        "segment_count": len(segments),
        "processing_speed": round(audio_duration / processing_time, 2) if processing_time > 0 else 0,
    }
    return {
        "language": output.get("language"),
        "duration": audio_duration,
        "transcript_text": transcript_text,
        **report,
    }, segments, report


async def clear_transcription_checkpoint(job):
    if job.get("checkpoint_enabled"):
        try:
            await asyncio.to_thread(delete_audio, transcription_checkpoint_key(job["transcription_id"]))
        except Exception:
            logger.warning("Could not remove transcription checkpoint")


async def finish_cancelled_transcription(client, job):
    key = transcription_checkpoint_key(job["transcription_id"])
    checkpoint = await client.get(generate_download_url(key, expiration=60))
    if checkpoint.status_code == 404:
        finished = await asyncio.to_thread(
            finish_transcription_job, job, {"cancelled": True}, error="Cancelled before any text was saved",
        )
    else:
        checkpoint.raise_for_status()
        result, segments, _ = transcription_result(checkpoint.json(), 0)
        if not segments or not result["transcript_text"].strip() or result["duration"] <= 0:
            finished = await asyncio.to_thread(
                finish_transcription_job, job, {"cancelled": True}, error="Cancelled before any text was saved",
            )
        else:
            result["cancelled"] = True
            finished = await asyncio.to_thread(finish_transcription_job, job, result, segments)
    if finished:
        await clear_transcription_checkpoint(job)


async def poll_transcription_job(client, job):
    try:
        job_id = quote(job["provider_job_id"], safe="")
        response = await client.get(f"{RUNPOD_BASE_URL}/status/{job_id}", headers=runpod_headers())
        cancel_requested = bool(job.get("cancel_requested_at"))
        if response.status_code == 404:
            if cancel_requested:
                await finish_cancelled_transcription(client, job)
            elif await asyncio.to_thread(finish_transcription_job, job, error="Runpod job expired or was removed"):
                await clear_transcription_checkpoint(job)
            return
        response.raise_for_status()
        data = response.json()
        status = data.get("status")
        if cancel_requested:
            if status in {"IN_QUEUE", "IN_PROGRESS"}:
                cancellation = await client.post(f"{RUNPOD_BASE_URL}/cancel/{job_id}", headers=runpod_headers())
                cancellation.raise_for_status()
                status = cancellation.json().get("status")
            if status in {"CANCELLED", "CANCELED", "FAILED", "TIMED_OUT"}:
                await finish_cancelled_transcription(client, job)
                return
            if status != "COMPLETED":
                return
            # A completed status returned by /cancel may not include the output.
            if data.get("status") != "COMPLETED":
                return
        if status == "COMPLETED":
            try:
                elapsed = (float(data.get("delayTime") or 0) + float(data.get("executionTime") or 0)) / 1000
                result, segments, _ = transcription_result(data["output"], elapsed)
                if not isinstance(segments, list) or any(not isinstance(segment, dict) for segment in segments):
                    raise ValueError("Invalid segments")
                for segment in segments:
                    if any(not math.isfinite(float(segment.get(field) or 0)) for field in ("start", "end")):
                        raise ValueError("Invalid segment time")
            except (AttributeError, KeyError, TypeError, ValueError):
                if await asyncio.to_thread(finish_transcription_job, job, error="Invalid transcription result"):
                    await clear_transcription_checkpoint(job)
                return
            if await asyncio.to_thread(finish_transcription_job, job, result, segments):
                await clear_transcription_checkpoint(job)
        elif status in {"FAILED", "CANCELLED", "TIMED_OUT"}:
            if await asyncio.to_thread(
                finish_transcription_job, job, error="Transcription provider could not process the audio"
            ):
                await clear_transcription_checkpoint(job)
    except Exception as error:
        logger.warning("Could not check transcription %s (%s)", job["transcription_id"], type(error).__name__)


async def poll_transcription_jobs(client):
    next_cleanup = 0.0
    while True:
        try:
            if credits.CREDITS_MODE != "disabled" and time.monotonic() >= next_cleanup:
                next_cleanup = time.monotonic() + 300
                await asyncio.to_thread(credits.expire_unsubmitted)
            jobs = await asyncio.to_thread(claim_transcription_jobs)
            await asyncio.gather(*(poll_transcription_job(client, job) for job in jobs))
        except Exception as error:
            logger.warning("Could not check pending transcriptions (%s)", type(error).__name__)
        await asyncio.sleep(5)


@app.post("/transcriptions/{transcription_id}/cancel", status_code=202)
def cancel_transcription(transcription_id: UUID, user: dict = Depends(get_current_user)):
    requested = supabase.rpc("request_transcription_cancel", {
        "p_transcription_id": str(transcription_id), "p_user_id": user["id"],
    }).execute().data
    if not requested:
        raise HTTPException(409, "This transcription cannot be cancelled")
    return {"status": "cancelling"}


@app.post("/upload-and-transcribe")
async def upload_and_transcribe(
    response: Response,
    file: UploadFile = File(...),
    language: str = "es",
    background: bool = False,
    folder_id: UUID | None = None,
    identify_speakers: bool = False,
    allow_partial: bool = False,
    current_user: dict = Depends(get_current_user)
):

    processing_start = time.perf_counter()

    user_id = current_user["id"]
    filename = file.filename or "audio"
    extension = Path(filename).suffix.lower()

    temp_path = None
    transcription_id = None
    object_key = None
    provider_submission_started = False
    preview_limit = None

    try:
        if credits.CREDITS_MODE != "disabled":
            background = True
        if background and not ASYNC_JOBS_ENABLED:
            raise HTTPException(status_code=503, detail="Background transcription is disabled")

        glossary = []
        if folder_id:
            folders = await asyncio.to_thread(get_folders, user_id)
            folder = next((entry for entry in folders if entry["id"] == str(folder_id)), None)
            if not folder:
                raise HTTPException(status_code=404, detail="Folder not found")
            glossary = folder.get("glossary") or []

        if extension not in ALLOWED_EXTENSIONS:
            raise HTTPException(status_code=400, detail="Audio format not allowed")

        if file.size is not None and file.size > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio file exceeds the size limit")

        audio_bytes = 0
        with tempfile.NamedTemporaryFile(suffix=extension, delete=False) as temp_file:
            temp_path = temp_file.name
            while chunk := await file.read(1024 * 1024):
                audio_bytes += len(chunk)
                if audio_bytes > MAX_AUDIO_BYTES:
                    raise HTTPException(status_code=413, detail="Audio file exceeds the size limit")
                await asyncio.to_thread(temp_file.write, chunk)

        if audio_bytes == 0:
            raise HTTPException(status_code=400, detail="Audio file is empty")

        if credits.CREDITS_MODE != "disabled":
            seconds = await asyncio.to_thread(credits.measure_audio_seconds, temp_path)
            if allow_partial:
                reservation = await asyncio.to_thread(
                    credits.reserve_transcription_with_limit, user_id, filename, language, seconds,
                )
                if reservation:
                    transcription_id = reservation["id"]
                    if reservation["seconds"] < seconds:
                        preview_limit = reservation["seconds"]
            else:
                transcription_id = await asyncio.to_thread(
                    credits.reserve_transcription, user_id, filename, language, seconds,
                )
            if not transcription_id:
                raise HTTPException(status_code=402, detail="Insufficient credit balance")
        else:
            transcription = await asyncio.to_thread(create_transcription, {
                "user_id": user_id,
                "filename": filename,
                "language": language,
                "status": "processing"
            })
            transcription_id = transcription["id"]

        object_key = create_audio_key(filename)
        tracked = await asyncio.to_thread(
            complete_transcription, transcription_id, user_id, {
                "storage_key": object_key,
                **({"folder_id": str(folder_id)} if folder_id else {}),
            },
        )
        if not tracked:
            raise HTTPException(status_code=409, detail="Transcription is no longer active")
        await asyncio.to_thread(upload_audio, temp_path, object_key)

        audio_url = generate_download_url(
            object_key,
            expiration=21600 if background else 3600,
        )

        checkpoint_enabled = background and CANCELLABLE_JOBS_ENABLED
        checkpoint_url = generate_checkpoint_upload_url(transcription_id) if checkpoint_enabled else None
        try:
            if background:
                async with httpx.AsyncClient(timeout=20) as client:
                    provider_submission_started = True
                    job_id = await submit_runpod_job(client, audio_url, language, glossary, identify_speakers, preview_limit, checkpoint_url)
            else:
                output = await execute_transcription(audio_url, language, glossary, identify_speakers)
        except httpx.HTTPError as error:
            status = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
            logger.warning(
                "RunPod request failed for transcription %s (%s, status %s)",
                transcription_id, type(error).__name__, status,
            )
            raise HTTPException(status_code=502, detail="Transcription provider unavailable") from None

        if background:
            registered = await asyncio.to_thread(
                register_transcription_job, transcription_id, user_id, job_id, object_key, checkpoint_enabled,
            )
            if not registered:
                raise HTTPException(status_code=409, detail="Transcription is no longer active")
            response.status_code = 202
            response.headers["Location"] = f"/transcriptions/{transcription_id}"
            return {"id": transcription_id, "status": "processing", "filename": filename,
                    "preview_limit_seconds": preview_limit}

        result, segments, report = transcription_result(output, time.perf_counter() - processing_start)
        audio_duration = result["duration"]
        transcript_text = result["transcript_text"]

        await asyncio.to_thread(
            save_segments,
            transcription_id,
            user_id,
            segments
        )

        completed_at = datetime.now(
            timezone.utc
        ).isoformat()

        completed = await asyncio.to_thread(
            complete_transcription,
            transcription_id,
            user_id,
            {
                "storage_key": object_key,
                **result,
                "status": "completed",
                "completed_at": completed_at,
            }
        )

        if not completed:
            raise HTTPException(status_code=409, detail="Transcription is no longer active")

        await asyncio.to_thread(
            record_usage,
            user_id=user_id,
            transcription_id=transcription_id,
            duration_seconds=audio_duration
        )

        return {
            "id": transcription_id,
            "status": "completed",
            "filename": filename,
            "storage_key": object_key,
            "language": output.get("language"),
            "duration": audio_duration,
            "completed_at": completed_at,
            "segments": segments,
            "text": transcript_text,
            "report": report
        }

    except (Exception, asyncio.CancelledError) as error:
        if isinstance(error, HTTPException):
            public_error = error
        else:
            logger.error(
                "Transcription %s failed (%s)",
                transcription_id, type(error).__name__,
            )
            public_error = HTTPException(status_code=500, detail="Could not process the audio")

        if transcription_id:
            try:
                await asyncio.to_thread(
                    fail_transcription,
                    transcription_id,
                    user_id,
                    public_error.detail,
                )
            except Exception as persistence_error:
                logger.error(
                    "Could not record failure for transcription %s (%s)",
                    transcription_id, type(persistence_error).__name__,
                )

        if object_key and not provider_submission_started and background:
            try:
                await asyncio.to_thread(delete_audio, object_key)
            except Exception:
                logger.warning("Could not remove audio for failed upload %s", transcription_id)

        if public_error is error or isinstance(error, asyncio.CancelledError):
            raise
        raise public_error from None

    finally:
        try:
            if temp_path:
                Path(temp_path).unlink(missing_ok=True)
        finally:
            await file.close()


# =====================================================
# HISTORIAL DE TRANSCRIPCIONES
# =====================================================

@app.get("/transcriptions")
def list_transcriptions(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    folder_id: str | None = None,
    category_id: str | None = None,
    tag_id: str | None = None,
    current_user: dict = Depends(get_current_user)
):

    try:

        records = get_transcriptions(
            current_user["id"],
            limit,
            offset,
            folder_id=folder_id,
            category_id=category_id,
            tag_id=tag_id,
        )

        return {
            "total": len(records),
            "limit": limit,
            "offset": offset,
            "transcriptions": records
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="History retrieval error"
        )


# =====================================================
# PAPELERA
# IMPORTANTE: estas rutas deben estar antes de
# /transcriptions/{transcription_id}
# =====================================================

@app.get("/transcriptions/trash")
def list_trash(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user)
):

    try:

        records = get_deleted_transcriptions(
            current_user["id"],
            limit,
            offset
        )

        return {
            "total": len(records),
            "transcriptions": records
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Trash retrieval error"
        )


@app.post("/transcriptions/trash/empty")
def clear_trash(
    current_user: dict = Depends(get_current_user)
):

    try:

        deleted = get_deleted_transcriptions(
            current_user["id"],
            limit=100
        )

        for transcription in deleted:
            storage_key = transcription.get("storage_key")

            if storage_key:
                delete_audio(storage_key)

        result = empty_trash(current_user["id"])

        return {
            "status": "emptied",
            "deleted_count": len(result)
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Could not empty trash"
        )


@app.post("/transcriptions/{transcription_id}/restore")
def restore_project(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = restore_transcription(
            transcription_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Deleted transcription not found"
            )

        return {
            "status": "restored",
            "transcription": result
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Could not restore transcription"
        )


@app.delete("/transcriptions/{transcription_id}/permanent")
def permanently_delete_project(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = get_transcription(
            transcription_id,
            current_user["id"],
            include_deleted=True
        )

        if not transcription or not transcription.get("is_deleted"):
            raise HTTPException(
                status_code=404,
                detail="Transcription not found in trash"
            )

        storage_key = transcription.get("storage_key")

        result = permanently_delete_transcription(
            transcription_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Could not delete transcription"
            )

        if storage_key:
            delete_audio(storage_key)

        return {
            "status": "permanently_deleted",
            "id": transcription_id
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Permanent deletion error"
        )


# =====================================================
# CARPETAS
# =====================================================

@app.get("/folders")
def list_folders(
    current_user: dict = Depends(get_current_user)
):

    try:
        return {
            "folders": get_folders(current_user["id"])
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Folder retrieval error"
        )


@app.post("/folders")
def add_folder(
    data: FolderCreate,
    current_user: dict = Depends(get_current_user)
):

    try:

        folder = create_folder(
            current_user["id"],
            data.name,
            data.description,
            data.color,
            data.glossary
        )

        return {
            "status": "created",
            "folder": folder
        }

    except ValueError as e:
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Folder creation error"
        )


@app.patch("/folders/{folder_id}")
def edit_folder(
    folder_id: str,
    data: FolderUpdate,
    current_user: dict = Depends(get_current_user)
):

    try:

        folder = update_folder(
            folder_id,
            current_user["id"],
            data.name,
            data.description,
            data.color,
            data.glossary
        )

        if not folder:
            raise HTTPException(
                status_code=404,
                detail="Folder not found"
            )

        return {
            "status": "updated",
            "folder": folder
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Folder update error"
        )


@app.delete("/folders/{folder_id}")
def remove_folder(
    folder_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = delete_folder(
            folder_id,
            current_user["id"]
        )

        return {
            "status": "deleted",
            "deleted": result
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Folder deletion error"
        )


@app.get("/folders/{folder_id}/transcriptions")
def list_folder_transcriptions(
    folder_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user)
):

    try:

        records = get_folder_transcriptions(
            folder_id,
            current_user["id"],
            limit,
            offset
        )

        return {
            "total": len(records),
            "transcriptions": records
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Folder transcription retrieval error"
        )


@app.patch("/transcriptions/{transcription_id}/folder")
def move_to_folder(
    transcription_id: str,
    data: MoveFolderRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = move_transcription_to_folder(
            transcription_id,
            data.folder_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return {
            "status": "moved",
            "transcription": result
        }

    except HTTPException:
        raise

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Could not move transcription"
        )


# =====================================================
# CATEGORÍAS
# =====================================================

@app.get("/categories")
def list_categories(
    current_user: dict = Depends(get_current_user)
):

    try:
        return {
            "categories": get_categories(current_user["id"])
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Category retrieval error"
        )


@app.post("/categories")
def add_category(
    data: CategoryCreate,
    current_user: dict = Depends(get_current_user)
):

    try:

        category = create_category(
            current_user["id"],
            data.name,
            data.color
        )

        return {
            "status": "created",
            "category": category
        }

    except ValueError as e:
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Category creation error"
        )


@app.patch("/categories/{category_id}")
def edit_category(
    category_id: str,
    data: CategoryUpdate,
    current_user: dict = Depends(get_current_user)
):

    try:

        category = update_category(
            category_id,
            current_user["id"],
            data.name,
            data.color
        )

        if not category:
            raise HTTPException(
                status_code=404,
                detail="Category not found"
            )

        return {
            "status": "updated",
            "category": category
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Category update error"
        )


@app.delete("/categories/{category_id}")
def remove_category(
    category_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = delete_category(
            category_id,
            current_user["id"]
        )

        return {
            "status": "deleted",
            "deleted": result
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Category deletion error"
        )


@app.patch("/transcriptions/{transcription_id}/category")
def assign_category(
    transcription_id: str,
    data: SetCategoryRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = set_transcription_category(
            transcription_id,
            data.category_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return {
            "status": "updated",
            "transcription": result
        }

    except HTTPException:
        raise

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Category assignment error"
        )


# =====================================================
# ETIQUETAS
# =====================================================

@app.get("/tags")
def list_tags(
    current_user: dict = Depends(get_current_user)
):

    try:
        return {
            "tags": get_tags(current_user["id"])
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag retrieval error"
        )


@app.post("/tags")
def add_tag(
    data: TagCreate,
    current_user: dict = Depends(get_current_user)
):

    try:

        tag = create_tag(
            current_user["id"],
            data.name,
            data.color
        )

        return {
            "status": "created",
            "tag": tag
        }

    except ValueError as e:
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag creation error"
        )


@app.patch("/tags/{tag_id}")
def edit_tag(
    tag_id: str,
    data: TagUpdate,
    current_user: dict = Depends(get_current_user)
):

    try:

        tag = update_tag(
            tag_id,
            current_user["id"],
            data.name,
            data.color
        )

        if not tag:
            raise HTTPException(
                status_code=404,
                detail="Tag not found"
            )

        return {
            "status": "updated",
            "tag": tag
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag update error"
        )


@app.delete("/tags/{tag_id}")
def remove_tag(
    tag_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = delete_tag(
            tag_id,
            current_user["id"]
        )

        return {
            "status": "deleted",
            "deleted": result
        }

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag deletion error"
        )


@app.post("/transcriptions/{transcription_id}/tags")
def assign_tag(
    transcription_id: str,
    data: AddTagRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = add_tag_to_transcription(
            transcription_id,
            data.tag_id,
            current_user["id"]
        )

        return {
            "status": "assigned",
            "tag": result
        }

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag assignment error"
        )


@app.delete("/transcriptions/{transcription_id}/tags/{tag_id}")
def unassign_tag(
    transcription_id: str,
    tag_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = remove_tag_from_transcription(
            transcription_id,
            tag_id,
            current_user["id"]
        )

        return {
            "status": "removed",
            "deleted": result
        }

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Tag removal error"
        )


# =====================================================
# DUPLICAR PROYECTOS
# =====================================================

@app.post("/transcriptions/{transcription_id}/duplicate")
def duplicate_project(
    transcription_id: str,
    data: DuplicateRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = duplicate_transcription(
            transcription_id,
            current_user["id"],
            data.title
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return {
            "status": "duplicated",
            "transcription": result
        }

    except HTTPException:
        raise

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Could not duplicate transcription"
        )


# =====================================================
# HISTORIAL DE VERSIONES
# =====================================================

@app.get("/transcriptions/{transcription_id}/versions")
def list_versions(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        versions = get_transcription_versions(
            transcription_id,
            current_user["id"]
        )

        if versions is None:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return {
            "versions": versions,
            "total": len(versions)
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Version history retrieval error"
        )


@app.get("/transcriptions/{transcription_id}/versions/{version_id}")
def version_detail(
    transcription_id: str,
    version_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        version = get_transcription_version(
            version_id,
            current_user["id"]
        )

        if (
            not version
            or version.get("transcription_id") != transcription_id
        ):
            raise HTTPException(
                status_code=404,
                detail="Version not found"
            )

        return version

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Version retrieval error"
        )


@app.post("/transcriptions/{transcription_id}/versions/compare")
def compare_versions(
    transcription_id: str,
    data: CompareVersionsRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = compare_transcription_versions(
            transcription_id,
            data.version_a_id,
            data.version_b_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return result

    except HTTPException:
        raise

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Version comparison error"
        )


@app.post("/transcriptions/{transcription_id}/versions/restore")
def restore_version(
    transcription_id: str,
    data: RestoreVersionRequest,
    current_user: dict = Depends(get_current_user)
):

    try:

        result = restore_transcription_version(
            transcription_id,
            data.version_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Version or transcription not found"
            )

        return {
            "status": "restored",
            "transcription": result
        }

    except HTTPException:
        raise

    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Version restoration error"
        )


# =====================================================
# DETALLE DE TRANSCRIPCIÓN
# =====================================================

@app.get("/transcriptions/{transcription_id}")
def transcription_detail(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = get_transcription(
            transcription_id,
            current_user["id"]
        )

        if not transcription:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return transcription

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Transcription retrieval error"
        )


# =====================================================
# ACTUALIZAR TRANSCRIPCIÓN
# =====================================================

class SpeakerName(BaseModel):
    name: str = Field(max_length=80)


@app.patch("/transcriptions/{transcription_id}/speakers/{speaker}")
def rename_speaker(
    transcription_id: UUID,
    speaker: str,
    data: SpeakerName,
    current_user: dict = Depends(get_current_user),
):
    if not re.fullmatch(r"SPEAKER_[0-9]+", speaker):
        raise HTTPException(status_code=422, detail="Invalid speaker")
    name = data.name.strip() or None
    if not rename_transcription_speaker(str(transcription_id), current_user["id"], speaker, name):
        raise HTTPException(status_code=404, detail="Speaker not found")
    return {"name": name}


@app.patch("/transcriptions/{transcription_id}")
def update_transcription(
    transcription_id: str,
    data: TranscriptionUpdate,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = update_transcription_text(
            transcription_id,
            current_user["id"],
            data.transcript_text
        )

        if not transcription:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        return {
            "status": "updated",
            "transcription": transcription
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Transcription update error"
        )


# =====================================================
# EXPORTAR TRANSCRIPCIÓN
# =====================================================

@app.post("/transcriptions/{transcription_id}/export")
def export_transcription(
    transcription_id: str,
    options: ExportOptions,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = get_transcription(
            transcription_id,
            current_user["id"]
        )

        if not transcription:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        if transcription.get("status") != "completed":
            raise HTTPException(
                status_code=400,
                detail="Transcription is not completed"
            )

        export_format = options.format.lower().strip()

        generators = {
            "txt": (
                generate_txt,
                "text/plain; charset=utf-8"
            ),
            "docx": (
                generate_docx,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            ),
            "pdf": (
                generate_pdf,
                "application/pdf"
            )
        }

        if export_format not in generators:
            raise HTTPException(
                status_code=400,
                detail="Unsupported export format"
            )

        generator, media_type = generators[export_format]

        file_content = generator(
            transcription,
            options.model_dump()
        )

        filename = (
            f"transcription_{transcription_id}.{export_format}"
        )

        encoded_filename = quote(filename)

        return StreamingResponse(
            BytesIO(file_content),
            media_type=media_type,
            headers={
                "Content-Disposition": (
                    f"attachment; filename*=UTF-8''{encoded_filename}"
                )
            }
        )

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Transcription export error"
        )


# =====================================================
# DESCARGAR AUDIO
# =====================================================

@app.get("/transcriptions/{transcription_id}/download")
def download_transcription_audio(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = get_transcription(
            transcription_id,
            current_user["id"]
        )

        if not transcription:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        storage_key = transcription.get("storage_key")

        if not storage_key:
            raise HTTPException(
                status_code=404,
                detail="Audio file not found"
            )

        return {
            "filename": transcription["filename"],
            "download_url": generate_download_url(
                storage_key,
                expiration=3600
            ),
            "expires_in": 3600
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Audio download error"
        )


# =====================================================
# ENVIAR A PAPELERA
# =====================================================

@app.delete("/transcriptions/{transcription_id}")
def remove_transcription(
    transcription_id: str,
    current_user: dict = Depends(get_current_user)
):

    try:

        transcription = get_transcription(
            transcription_id,
            current_user["id"]
        )

        if not transcription:
            raise HTTPException(
                status_code=404,
                detail="Transcription not found"
            )

        if transcription["status"] == "processing" and credits.CREDITS_MODE != "disabled":
            raise HTTPException(status_code=409, detail="Wait for transcription to finish before deleting it")

        result = delete_transcription(
            transcription_id,
            current_user["id"]
        )

        if not result:
            raise HTTPException(
                status_code=404,
                detail="Could not move transcription to trash"
            )

        return {
            "status": "moved_to_trash",
            "id": transcription_id,
            "filename": transcription["filename"]
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Transcription deletion error"
        )