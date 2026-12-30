FROM node:22-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

ARG VITE_API_URL=http://localhost:3000
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build

EXPOSE 10000
CMD ["npm", "run", "preview", "--", "--host", "0.0.0.0", "--port", "10000"]
