FROM node:24-alpine

WORKDIR /app

ENV PATH /app/node_modules/.bin:$PATH

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY . ./

CMD ["pnpm", "run", "dev", "--", "--host"]
