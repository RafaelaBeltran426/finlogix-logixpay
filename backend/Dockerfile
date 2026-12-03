FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

# Superficie mínima: sin npm/yarn en la imagen final (la app no tiene dependencias)
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
# Archivos propiedad de root y de solo lectura para el usuario de ejecución
COPY package.json server.js ./

# Usuario no-root (uid 1000) incluido en la imagen oficial
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# JWT_SECRET y DEMO_USER_JSON se inyectan en runtime (Secrets Manager -> --env-file)
CMD ["node", "server.js"]
