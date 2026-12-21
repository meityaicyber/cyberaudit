FROM python:3.12-slim

WORKDIR /app

# Install system dependencies for python-magic and file conversion
RUN apt-get update && \
    apt-get upgrade -y && \
    apt-get install -y --no-install-recommends libmagic1 curl libreoffice-writer-nogui && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

ENV PIP_DEFAULT_TIMEOUT=300 \
    PIP_RETRIES=15

# Install Python dependencies (supports local pre-downloaded wheel directory if provided)
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=wheels,target=/app/wheels \
    pip install --upgrade "pip>=26.3.1" "setuptools>=78.1.1" "wheel>=0.46.2" "jaraco.context>=6.1.0" && \
    pip install --default-timeout=300 --retries=15 --prefer-binary --no-compile --find-links=/app/wheels -r requirements.txt


# Copy application code
COPY alembic ./alembic
COPY app ./app
COPY scripts ./scripts
COPY *.ini *.py *.sh ./

# Make entrypoint executable (strip Windows line-endings if present)
RUN sed -i 's/\r$//' entrypoint.sh && chmod +x entrypoint.sh

# Create storage directory and non-root application user
RUN groupadd -r appuser && useradd -r -g appuser -d /app -s /sbin/nologin appuser && \
    mkdir -p /storage/reports /app/.cache/huggingface && \
    chown -R appuser:appuser /app /storage/reports

ENV HF_HOME=/app/.cache/huggingface

USER appuser

EXPOSE 8002

ENTRYPOINT ["./entrypoint.sh"]
