# Build stage
FROM node:20-alpine AS build

WORKDIR /app

ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit

COPY . .
RUN npm run build

# Production stage
FROM nginxinc/nginx-unprivileged:1.29-alpine

USER root
RUN apk upgrade --no-cache && apk add --no-cache openssl

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Host certificates must be mounted at runtime via ./frontend/certs:/etc/nginx/certs:ro.
# Generate ephemeral self-signed dev cert at build time if not mounted so private keys
# from host build contexts are never copied into immutable image layers.
RUN mkdir -p /etc/nginx/certs && \
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
        -keyout /etc/nginx/certs/key.pem \
        -out /etc/nginx/certs/cert.pem \
        -subj "/CN=localhost" \
        -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" && \
    chown -R 101:101 /etc/nginx/certs /usr/share/nginx/html && \
    chmod 644 /etc/nginx/certs/cert.pem && \
    chmod 600 /etc/nginx/certs/key.pem

USER nginx

EXPOSE 8080 8443

CMD ["nginx", "-g", "daemon off;"]
