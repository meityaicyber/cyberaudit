FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09

WORKDIR /app

# Use the distribution's patched libraries and isolate application packages.
# Remove the bootstrap wheel packages after creating the Python environment.
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates python3 python3-venv libgomp1 && \
    python3 -m venv /opt/venv && \
    apt-get purge -y --auto-remove python3-venv && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/venv/bin:${PATH}" \
    PIP_DEFAULT_TIMEOUT=300 \
    PIP_RETRIES=15

COPY backend/ai_pipeline/requirements.txt ./req_api.txt
COPY document-standardization/requirements.txt ./req_ml.txt

# pip vendors a separate setuptools copy. Keep the installer out of the runtime.
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=backend/ai_pipeline/wheels,target=/wheels \
    pip install --upgrade "pip>=26.3.1" "setuptools>=78.1.1" "wheel>=0.46.2" "jaraco.context>=6.1.0" && \
    pip install --default-timeout=300 --retries=15 --prefer-binary --no-compile --only-binary=:all: --find-links=/wheels -r req_api.txt -r req_ml.txt && \
    python -m pip check && \
    python -m pip uninstall -y pip

# Copy application and ML code
COPY backend/ai_pipeline/*.py ./
COPY document-standardization /document-standardization

RUN groupadd -r appuser && useradd -r -g appuser -d /app -s /sbin/nologin appuser && \
    mkdir -p /app/.cache/huggingface && \
    chown -R appuser:appuser /app

ENV HF_HOME=/app/.cache/huggingface

USER appuser

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
