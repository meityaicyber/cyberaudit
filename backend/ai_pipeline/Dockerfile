FROM python:3.11-slim

WORKDIR /app

# Install system dependencies if required for ML packages
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends \
    build-essential \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

ENV PIP_DEFAULT_TIMEOUT=300 \
    PIP_RETRIES=15

COPY backend/ai_pipeline/requirements.txt ./req_api.txt
COPY document-standardization/requirements.txt ./req_ml.txt

RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=backend/ai_pipeline/wheels,target=/wheels \
    pip install --upgrade "pip>=26.3.1" "setuptools>=78.1.1" "wheel>=0.46.2" "jaraco.context>=6.1.0" && \
    pip install --default-timeout=300 --retries=15 --prefer-binary --no-compile --find-links=/wheels -r req_api.txt -r req_ml.txt

# Copy application and ML code
COPY backend/ai_pipeline/*.py ./
COPY document-standardization /document-standardization

RUN groupadd -r appuser && useradd -r -g appuser -d /app -s /sbin/nologin appuser && \
    mkdir -p /app/.cache/huggingface && \
    chown -R appuser:appuser /app

ENV HF_HOME=/app/.cache/huggingface

USER appuser

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
