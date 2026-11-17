FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY mr_h_studio_lms_course_portal.html ./

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000
USER node

CMD ["node", "src/server.js"]
