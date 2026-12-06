# syntax=docker/dockerfile:1

FROM python:3.13-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY backend/requirements.txt ./requirements.txt
RUN pip install --upgrade pip && pip install --no-cache-dir -r requirements.txt


FROM python:3.13-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    PATH="/opt/venv/bin:$PATH"

RUN groupadd --gid 10001 app && \
    useradd --uid 10001 --gid app --create-home --shell /sbin/nologin app

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY --chown=app:app brand.config.json brand.schema.json ./
COPY --chown=app:app backend ./backend
COPY --chown=app:app frontend/public/geo/pus ./frontend/public/geo/pus
COPY --chown=app:app frontend/public/geo/states ./frontend/public/geo/states

RUN mkdir -p /app/backend/data && chown -R app:app /app/backend/data

WORKDIR /app/backend
USER app

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3).read()"]

CMD ["bash", "scripts/render-start.sh"]
