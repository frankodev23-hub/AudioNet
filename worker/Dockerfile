FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1
ENV PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    python3-venv \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .

RUN python3 -m pip install --upgrade pip setuptools wheel

ARG ENABLE_DIARIZATION=false
RUN if [ "$ENABLE_DIARIZATION" = "true" ]; then \
      python3 -m pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.8.0 torchaudio==2.8.0 && \
      python3 -m pip install torchcodec==0.7.0 pyannote.audio==4.0.4; \
    else \
      python3 -m pip install --index-url https://download.pytorch.org/whl/cu124 torch==2.6.0; \
    fi
RUN python3 -m pip install -r requirements.txt

COPY handler.py .

CMD ["python3", "-u", "handler.py"]