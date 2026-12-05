FROM node:22-alpine AS frontend

WORKDIR /build
COPY package.json package-lock.json vite.config.js ./
RUN npm ci
COPY frontend ./frontend
# The React app imports the LiteBooks icon from static/brand, which the
# Django templates also serve, so the two always use the same file.
COPY static/brand ./static/brand
RUN npm run build

FROM python:3.13-slim

ARG LITEBOOKS_GIT_SHA=unknown
ARG LITEBOOKS_BUILD_TIME=unknown

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LITEBOOKS_GIT_SHA=${LITEBOOKS_GIT_SHA} \
    LITEBOOKS_BUILD_TIME=${LITEBOOKS_BUILD_TIME}

WORKDIR /app

RUN addgroup --system litebooks && adduser --system --ingroup litebooks litebooks

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
COPY --from=frontend /build/static/frontend /app/static/frontend
RUN chmod +x /app/docker/entrypoint.sh && \
    python manage.py collectstatic --noinput && \
    mkdir -p /app/media && \
    chown -R litebooks:litebooks /app

USER litebooks

EXPOSE 8000
ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["gunicorn", "litebooks.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--access-logfile", "-"]
