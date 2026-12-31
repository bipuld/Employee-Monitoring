FROM node:24-slim AS portal
WORKDIR /portal
COPY portal/package*.json ./
RUN npm ci --no-fund --no-audit
COPY portal ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 WEB_APP=/app/portal
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./
COPY --from=portal /portal/dist /app/portal
RUN DEBUG=1 python manage.py collectstatic --noinput -v 0
RUN useradd app
USER app
CMD ["sh", "-c", "python manage.py migrate --noinput && exec daphne -b 0.0.0.0 -p ${PORT:-8000} --proxy-headers config.asgi:application"]
