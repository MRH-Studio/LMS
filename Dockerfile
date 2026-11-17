FROM node:20-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY src ./src
COPY public ./public
COPY styles ./styles
COPY tailwind.config.cjs ./
COPY mr_h_studio_lms_course_portal.html ./
RUN npm run build:css

FROM node:20-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=build --chown=node:node /app/src ./src
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/mr_h_studio_lms_course_portal.html ./

USER node
EXPOSE 4000
CMD ["node", "src/server.js"]
