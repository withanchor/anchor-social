# Hosting

## As deployed (16 December 2026)

https://social.withanchor.dev runs on a shared server (Ubuntu 24.04) that
already runs other sites under Dokploy. Dokploy's Traefik already holds
ports 80 and 443, so instead of the Caddy plan below:

- `deploy/compose.yml` runs three containers from `/opt/anchor-social`:
  `anchor-social-api` (the wrapper, on a private network only),
  `anchor-social-seller` (Anchor's seller from the public repository at
  `dc80a12`, which gives an https resource URL behind Traefik; its config and sales ledger in the `seller-data` volume) and
  `anchor-social-site` (the page). None publishes a port on the host.
- `deploy/traefik-anchor-social.yml` is copied to
  `/etc/dokploy/traefik/dynamic/anchor-social.yml`: `/v1` and `/health` go
  to the seller, the rest to the page, HTTP redirects to HTTPS, and the
  certificate comes from Let's Encrypt. Other sites' routes are untouched.
- The Monid key is in `/etc/anchor-social/monid.env` (root, mode 600),
  written by the owner with `deploy/set-monid-key.sh`. No wallet key is on
  the server; `payTo` is in `seller/seller.json`.
- `deploy/seller-start.mjs` looks up Traefik's address at each start so the
  seller trusts its `X-Forwarded-For` for per-buyer limits.
- DNS: an `A` record `social` → the server's address.

Since 21 December 2026 the seller sells for real USDC on Base: the server
sets `SELLER_NETWORK=base-mainnet` in a `.env` beside `deploy/compose.yml`,
kept on the server and not in this repository. `seller/seller.json` still
names `base-sepolia`; `deploy/seller-start.mjs` replaces the network at
each start. Before that date the site sold on Base Sepolia, for test USDC.

To update: upload the repository to `/opt/anchor-social` (`git archive HEAD
| ssh <server> 'tar -x -C /opt/anchor-social'`), then
`docker compose up -d --build` in `/opt/anchor-social/deploy`.

Sales: `docker exec anchor-social-seller node /anchor/packages/cli/src/main.ts
sell earnings --config /data/seller.json`.

## The original proposal

## What has to run

Two long-lived Node processes and a file that must survive restarts:

1. this API, on 127.0.0.1:4030, with `MONID_API_KEY` in its environment;
2. Anchor's seller (`sell start --config seller/seller.json`), on
   127.0.0.1:4021, which keeps `seller/sales.ledger.jsonl` and checks each
   sale against the chain until its finalised block;
3. an HTTPS front on 443 that sends `/v1/*` and `/health` to the seller and
   serves the landing page itself (the seller answers 404 on any path it
   does not price, so the page cannot go through it).

That rules out serverless (Vercel functions, Lambda): no process stays up
to confirm sales, and there is no disk for the ledger. A small always-on
machine with a disk fits.

## Recommended: one small VPS with Caddy

- **Host:** a 1 vCPU / 1-2 GB VPS: Hetzner Cloud's smallest shared plan
  (about EUR 4-5 a month) or a DigitalOcean basic droplet (about $6 a
  month). Prices are approximate; check them before buying.
- **Front:** Caddy, which gets and renews the TLS certificate itself.
  Because it runs on the same machine, the seller's default
  `forwardedFrom: ["127.0.0.1", "::1"]` already trusts its
  `X-Forwarded-For`, so the per-source limit counts real buyers.
- **Processes:** two systemd units (`anchor-social-api`, `anchor-seller`),
  `Restart=always`, run as an unprivileged user. Node 22.18 or later.
- **Ledger:** on the VPS disk; copy `sales.ledger.jsonl` off the machine
  daily (a cron job to object storage is enough). It is the record of every
  sale.

Sketch of the Caddyfile (the host name is the one the owner chooses):

```
social.withanchor.dev {
    handle /v1* { reverse_proxy 127.0.0.1:4021 }
    handle /health { reverse_proxy 127.0.0.1:4021 }
    handle { root * /srv/anchor-social/site; file_server }
}
```

### Alternative: a container host with a volume

Fly.io (one small machine plus a 1 GB volume, a few dollars a month) or
Railway (about $5 a month with a volume) work too: one container running
both processes under a tiny supervisor, the ledger on the volume, the Monid
key as a platform secret (`fly secrets set MONID_API_KEY=...`, typed by the
owner). The VPS is simpler to reason about for a ledger file.

## Where the settings go

- **Monid key:** set by the owner on the server, never in the repository:
  a root-owned, mode-600 environment file read by the API's unit only
  (`EnvironmentFile=/etc/anchor-social/monid.env`), or a platform secret on
  a container host. The seller's unit does not get it.
- **Receiving address:** not a secret; it is `payTo` in `seller.json`. The
  key of that wallet never goes on the server: the proxy holds no key, and
  payments go from the buyer straight to the address.
- **No wallet key anywhere on the server.** Both processes refuse to start
  beside `EVM_PRIVATE_KEY`.

## DNS

One record at the subdomain's DNS host, pointing at the VPS: `A` (and
`AAAA`) to its address, or a `CNAME` to the container host's name. The
owner makes it; nothing here changes DNS.

## Running costs

- Server: about $5-6 a month.
- Monid: $0.00015 a delivered or attempted paid call; unpaid requests cost
  nothing, because they never reach the API. 10,000 paid calls is $1.50.
  Set a Monid workspace budget as a hard cap.
- Facilitator: PayAI's, free on test networks. x402.org's (the Base
  Sepolia default) needs no account, but on 2026-12-16 its only Base
  Sepolia sender was out of gas; `seller.json` uses PayAI. Watch for
  `invalid_exact_evm_transaction_failed` in the seller's log: it means
  the facilitator could not settle, and the buyer was not charged.
- Income: 0.01 USDC a call. On Base Sepolia, as first deployed, that is
  test USDC, worth nothing; on Base, since 21 December 2026, it is real
  USDC.

## Before it is public

- The subdomain is social.withanchor.dev (owner, 2026-12-16); its DNS record is still to be made.
- `seller.json` is filled in (receiving address, refund contact).
- Set the Monid workspace budget.
- Watch the logs for a day: `journalctl -u anchor-social-api` shows each
  Monid run's cost and the running total.
