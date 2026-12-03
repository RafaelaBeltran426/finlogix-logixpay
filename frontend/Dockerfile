# Nginx oficial "unprivileged": corre como uid 101 (no-root) y escucha en 8080
FROM nginxinc/nginx-unprivileged:1.28-alpine-slim

USER root
RUN apk update && apk upgrade --no-cache

COPY nginx.conf /etc/nginx/nginx.conf
COPY index.html app.js styles.css /usr/share/nginx/html/

# Usuario no-root explícito
USER 101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
