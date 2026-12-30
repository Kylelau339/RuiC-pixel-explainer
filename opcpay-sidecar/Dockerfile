FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY lib ./lib
COPY scripts ./scripts
ENV NODE_ENV=production
ENV PORT=8790
EXPOSE 8790
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
