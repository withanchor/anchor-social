FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*

# Anchor's seller from the public repository, at a known commit.
ARG ANCHOR_COMMIT=dc80a12
RUN git clone https://github.com/withanchor/anchor.git /anchor \
 && git -C /anchor checkout --quiet "$ANCHOR_COMMIT" \
 && cd /anchor && npm ci --omit=dev --ignore-scripts

WORKDIR /app
COPY seller/seller.json ./seller.json
COPY deploy/seller-start.mjs ./seller-start.mjs
RUN mkdir -p /data && chown node:node /data
USER node
ENV HOME=/data
CMD ["node", "seller-start.mjs"]
