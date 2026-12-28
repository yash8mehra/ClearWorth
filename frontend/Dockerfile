FROM node:24-slim AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG SITE_URL=http://localhost:8080
ARG CONTACT_EMAIL=
ARG SIGNUPS_OPEN=true
RUN SITE_URL=$SITE_URL VITE_CONTACT_EMAIL=$CONTACT_EMAIL VITE_SIGNUPS_OPEN=$SIGNUPS_OPEN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 8080
