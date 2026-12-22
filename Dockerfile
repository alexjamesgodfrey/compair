# The fictional contest. It needs no accounts and stores nothing.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=5173
EXPOSE 5173
CMD ["node", "scripts/demo.mjs"]
