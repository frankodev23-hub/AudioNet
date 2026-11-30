import time
import os
import tempfile
import logging
import re
import unicodedata
from bisect import bisect_right
from collections import Counter
import requests
import runpod
import torch

from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio
from transformers import pipeline


# ============================================================
# CONFIGURACIÓN
# ============================================================

WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "float16")

CAP_PUNCT_ENABLED = os.getenv(
    "CAP_PUNCT_ENABLED", "true"
).lower() == "true"

CAP_PUNCT_MODEL = os.getenv(
    "CAP_PUNCT_MODEL", "HiTZ/cap-punct-es"
)

CAP_PUNCT_BATCH_SIZE = int(
    os.getenv("CAP_PUNCT_BATCH_SIZE", "8")
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("audionet-worker")


# ============================================================
# MODELOS
# ============================================================

whisper_model = None
cap_punct_pipeline = None
diarization_pipeline = None


def get_whisper_model():
    global whisper_model

    if whisper_model is None:
        logger.info("Cargando modelo Whisper: %s", WHISPER_MODEL)

        whisper_model = WhisperModel(
            WHISPER_MODEL,
            device="cuda",
            compute_type=WHISPER_COMPUTE_TYPE
        )

        logger.info("Whisper cargado correctamente.")

    return whisper_model


def get_cap_punct_pipeline():
    global cap_punct_pipeline

    if not CAP_PUNCT_ENABLED:
        return None

    if cap_punct_pipeline is None:
        logger.info(
            "Cargando modelo de puntuación: %s",
            CAP_PUNCT_MODEL
        )

        device = 0 if torch.cuda.is_available() else -1

        cap_punct_pipeline = pipeline(
            task="translation",
            model=CAP_PUNCT_MODEL,
            tokenizer=CAP_PUNCT_MODEL,
            device=device
        )

        logger.info("Modelo HiTZ cargado correctamente.")

    return cap_punct_pipeline


# ============================================================
# RESTAURACIÓN DE PUNTUACIÓN Y MAYÚSCULAS
# ============================================================

def preserves_transcription(original, revised):
    original = unicodedata.normalize("NFC", original)
    revised = unicodedata.normalize("NFC", revised)
    # Keep words and decimal separators intact when comparing a correction.
    tokens = r"\d+(?:[.,]\d+)*|[^\W_]+"
    if re.findall(tokens, original.casefold()) != re.findall(tokens, revised.casefold()):
        return False

    original_marks = Counter(char for char in original if unicodedata.category(char).startswith("P"))
    revised_marks = Counter(char for char in revised if unicodedata.category(char).startswith("P"))
    return not (original_marks - revised_marks)


def restore_segment_texts(texts):
    """
    Restaura puntuación y mayúsculas en una lista de segmentos.

    Mantiene la correspondencia entre cada texto original
    y su resultado restaurado.
    """

    if not texts:
        return []

    if not CAP_PUNCT_ENABLED:
        return texts

    try:
        model = get_cap_punct_pipeline()

        if model is None:
            return texts

        restored_texts = []

        for index in range(
            0,
            len(texts),
            CAP_PUNCT_BATCH_SIZE
        ):
            batch = texts[
                index:index + CAP_PUNCT_BATCH_SIZE
            ]

            results = model(
                batch,
                batch_size=CAP_PUNCT_BATCH_SIZE
            )

            if not isinstance(results, list) or len(results) != len(batch):
                logger.warning("La respuesta del corrector no coincide con el lote; se conserva Whisper.")
                restored_texts.extend(batch)
                continue

            for original_text, result in zip(batch, results):
                restored = (
                    result.get("translation_text", "")
                    if isinstance(result, dict)
                    else ""
                )

                restored = restored.strip()

                if not restored or not preserves_transcription(original_text, restored):
                    restored = original_text

                restored_texts.append(restored)

        return restored_texts

    except Exception:
        logger.exception(
            "Error restaurando puntuación. "
            "Se conservarán los textos originales."
        )

        return texts


# ============================================================
# PROCESAMIENTO DEL AUDIO
# ============================================================

def speaker_turns(audio):
    global diarization_pipeline
    token = os.getenv("HF_TOKEN", "").strip()
    if not token:
        raise RuntimeError("Speaker identification is not configured")
    if diarization_pipeline is None:
        from pyannote.audio import Pipeline

        model = Pipeline.from_pretrained(
            "pyannote/speaker-diarization-community-1", token=token,
        )
        model.to(torch.device("cuda" if torch.cuda.is_available() else "cpu"))
        diarization_pipeline = model
    result = diarization_pipeline({"waveform": torch.from_numpy(audio).unsqueeze(0), "sample_rate": 16000})
    return [(turn.start, turn.end, speaker) for turn, _, speaker
            in result.exclusive_speaker_diarization.itertracks(yield_label=True)]


def segments_with_speakers(segments, turns):
    end_times = [end for _, end, _ in turns]

    def identify(start, end):
        best_overlap = 0
        label = None
        for index in range(bisect_right(end_times, start), len(turns)):
            turn_start, turn_end, speaker = turns[index]
            if turn_start >= end:
                break
            overlap = min(end, turn_end) - max(start, turn_start)
            if overlap > best_overlap:
                best_overlap = overlap
                label = speaker
        return label

    def row(start, end, text, speaker):
        return {"start": round(start, 2), "end": round(end, 2),
                "text": text.strip(), "speaker": speaker}

    for segment in segments:
        words = segment.words
        # If Whisper cannot align every token, keep the full segment text.
        if not words or "".join(word.word for word in words).strip() != segment.text.strip():
            yield row(segment.start, segment.end, segment.text, identify(segment.start, segment.end))
            continue
        group = []
        speaker = identify(words[0].start, words[0].end)
        for word in words:
            current = identify(word.start, word.end)
            if group and current != speaker:
                yield row(group[0].start, group[-1].end, "".join(item.word for item in group), speaker)
                group = []
            group.append(word)
            speaker = current
        if group:
            yield row(group[0].start, group[-1].end, "".join(item.word for item in group), speaker)


def transcribe_audio(audio_path, language=None, glossary=None, identify_speakers=False, preview_limit=None, checkpoint_url=None):
    whisper = get_whisper_model()
    audio = decode_audio(audio_path, sampling_rate=16000) if identify_speakers or preview_limit else audio_path
    if preview_limit:
        audio = audio[:preview_limit * 16000]
    requested_language = (language or "").strip().lower()
    segments, info = whisper.transcribe(
        audio,
        language=None if requested_language in ("", "auto") else requested_language,
        task="transcribe",
        vad_filter=True,
        hotwords=", ".join(glossary) if glossary else None,
        word_timestamps=identify_speakers,
    )
    recognized = []
    original_segments = []
    last_checkpoint = None

    def save_checkpoint(force=False):
        nonlocal last_checkpoint
        if not checkpoint_url or not original_segments:
            return
        now = time.monotonic()
        if not force and last_checkpoint is not None and now - last_checkpoint < 2:
            return
        last_checkpoint = now
        try:
            response = requests.put(checkpoint_url, json={
                "language": info.language,
                "duration": max(row["end"] for row in original_segments),
                "segments": original_segments,
            }, timeout=3)
            if not response.ok:
                logger.warning("Checkpoint upload failed (%s)", response.status_code)
        except requests.RequestException:
            logger.warning("Checkpoint upload failed")

    for segment in segments:
        if identify_speakers:
            recognized.append(segment)
        original_segments.append({
            "start": round(segment.start, 2),
            "end": round(segment.end, 2),
            "text": segment.text.strip(),
        })
        save_checkpoint()
    save_checkpoint(force=True)
    if identify_speakers and recognized:
        original_segments = list(segments_with_speakers(recognized, speaker_turns(audio)))
        save_checkpoint(force=True)

    # Restaurar cada segmento individualmente.
    original_texts = [
        segment["text"]
        for segment in original_segments
    ]

    restored_texts = (
        restore_segment_texts(original_texts) if info.language == "es" else original_texts
    )

    # Actualizar solamente el texto.
    # Los tiempos originales de Whisper se conservan.
    for index, segment in enumerate(original_segments):
        if index < len(restored_texts):
            segment["text"] = restored_texts[index]

    # Capitalize only the first letter, even when the transcript starts with punctuation.
    for segment in original_segments:
        text = segment["text"]
        first_letter = next((index for index, char in enumerate(text) if char.isalpha()), None)
        if first_letter is not None:
            segment["text"] = text[:first_letter] + text[first_letter].upper() + text[first_letter + 1:]
            break

    # Construir el texto completo desde los segmentos finales.
    transcript_text = " ".join(
        segment["text"]
        for segment in original_segments
        if segment["text"]
    )

    return {
        "status": "completed",
        "language": info.language,
        "duration": info.duration,
        "segments": original_segments,
        "text": transcript_text
    }


# ============================================================
# RUNPOD HANDLER
# ============================================================

def handler(job):

    data = job.get("input", {}) or {}

    audio_url = data.get("audio_url")

    if not audio_url:
        return {
            "error": "Falta audio_url"
        }

    language = data.get("language")
    preview_limit = data.get("preview_limit_seconds")
    if preview_limit is not None and (type(preview_limit) is not int or preview_limit <= 0):
        return {"error": "Invalid audio time limit"}

    try:
        with tempfile.TemporaryDirectory() as temp_dir:

            audio_path = os.path.join(
                temp_dir,
                "audio_input"
            )

            logger.info("Descargando audio...")

            response = requests.get(
                audio_url,
                timeout=300
            )

            response.raise_for_status()

            with open(audio_path, "wb") as audio_file:
                audio_file.write(response.content)

            logger.info("Audio descargado correctamente.")

            result = transcribe_audio(
                audio_path,
                language=language,
                glossary=data.get("glossary"),
                identify_speakers=data.get("identify_speakers") is True,
                preview_limit=preview_limit,
                checkpoint_url=data.get("checkpoint_upload_url"),
            )

            logger.info(
                "Transcripción completada. Segmentos: %s",
                len(result["segments"])
            )

            return result

    except Exception as error:

        logger.exception("Error procesando el audio.")

        return {
            "error": str(error)
        }


# ============================================================
# INICIO DEL WORKER
# ============================================================

if __name__ == "__main__":

    runpod.serverless.start({
        "handler": handler
    })