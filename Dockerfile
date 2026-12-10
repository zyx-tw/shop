# The service: the MCP tools at /mcp and the check API for the price-drop timer.
FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && rm -rf /root/.npm
COPY app.mjs ./
COPY lib ./lib
# The database lives in /data, a volume that must belong to uid 1000.
RUN mkdir -p /data && chown node:node /data
ENV PORT=8080 SHOP_DATA=/data NODE_NO_WARNINGS=1
EXPOSE 8080
USER node
CMD ["node", "app.mjs"]
