FROM node:22-alpine
WORKDIR /app
RUN addgroup -g 8795 -S cdadmin && adduser -u 8795 -S -G cdadmin -H cdadmin
COPY package.json server.js ./
COPY src ./src
COPY bin ./bin
COPY public ./public
ENV NODE_ENV=production CD_ADMIN_DATA_DIR=/var/lib/cachedeep-admin
USER 8795:8795
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
