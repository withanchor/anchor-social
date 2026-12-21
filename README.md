# anchor-social

A worked example of selling an API with Anchor, the open-source payments
engine. This repository wraps an existing data API (Monid's TikTok
endpoints) and puts Anchor's seller in front of it, so anyone with a wallet
can buy one lookup at a time over x402, with no account or API key.

Live at **https://social.withanchor.dev**, on Base, for real USDC, since
21 December 2026. A paid call there costs real money; test USDC does not
pay it.

- Each paid request is one TikTok lookup and costs **0.01 USDC**.
- The buyer is charged only when the data is delivered.
- Every sale is checked against the chain at the finalised block and gets a
  receipt.

```
buyer ──x402──▶ Anchor seller (:4021) ──▶ this API (:4030) ──▶ api.monid.ai
                asks for payment,         checks input, runs one
                verifies, settles only    Monid endpoint, answers
                on a 2xx, keeps the       clean JSON
                sales ledger
```

## What it sells

| Route | Input | Monid endpoint | Price |
|---|---|---|---|
| `GET /v1/tiktok/profile` | `handle` (with or without @) or `user_id` | `litescrape /tiktok/profile` | 0.01 USDC |
| `GET /v1/tiktok/video` | `url` (a tiktok.com link) or `video_id` | `litescrape /tiktok/video` | 0.01 USDC |
| `GET /v1/tiktok/transcript` | `url` or `video_id`, optional `language` (e.g. `eng-US`) | `litescrape /tiktok/transcript` | 0.01 USDC |
| `GET /v1/tiktok/trending` | optional `count`, 1 to 35, default 10 | `litescrape /tiktok/trending-feed` | 0.01 USDC |
| `GET /v1`, `GET /health` | none | none | free |

Inputs match `monid inspect -p litescrape -e <endpoint>` as read on
2026-12-16. Each Monid run costs us $0.00015.

Try it without paying: an unpaid request answers `402 Payment Required`
with the price, the network and the address in a standard x402 v2
`PAYMENT-REQUIRED` header.

```powershell
curl.exe -i "https://social.withanchor.dev/v1/tiktok/profile?handle=tiktok"
```

As read on 21 December 2026, the live site's header asks for:

| Field | Value |
|---|---|
| scheme | `exact` |
| network | `eip155:8453` (Base) |
| asset | USDC, `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| amount | `10000` (0.01 USDC) |
| pay to | `0xA3b74f01364e8456e4a5128707AC76cc16F6393F` |
| valid for | up to 60 s |

### Buying from the live site

It costs real money, so a buyer needs a real-funds setup. With Anchor that
is a wallet made for real funds, a spending rule you signed that names the
address above, the signer, and the payment server:
https://withanchor.dev/docs/mainnet/. A test wallet does not pay it, and
`fetch` pays on test networks only and refuses this one. Anchor's payment
server never pays more than 0.10 USDC a payment or 2.00 USDC in total.
Payments on a blockchain are final.

To read the price with Anchor, paying nothing:

```powershell
npx @withanchor/cli@beta quote "https://social.withanchor.dev/v1/tiktok/profile?handle=tiktok" --network base-mainnet
```

Any other x402 v2 client with USDC on Base can pay it too.

## How it is built

Two small processes, and neither holds a wallet key.

**The wrapper** (`src/`, no dependencies) is an ordinary HTTP API. It knows
nothing about payments. `src/routes.ts` checks each route's input,
`src/monid.ts` runs one Monid endpoint and waits for its result, and
`src/server.ts` turns the result into clean JSON and a status code. The
tests (`test/`) run it against a fake Monid, offline.

**Anchor's seller** (`seller/seller.json`) sits in front. It is not code in
this repository: it is `sell start` from Anchor's command line, given a
config that names the upstream, the network, the receiving address
(`payTo`), the facilitator, a price for each route, the refund terms and
the rate limits. For each request it asks for payment, verifies the
buyer's signed authorisation, calls the wrapper, and settles only if the
wrapper answers 2xx (the `authorization` flow). It keeps the sales ledger
and checks each sale on the chain until the finalised block.

### Who pays when something fails

Because the seller settles only on a 2xx, the wrapper answers 2xx only when
it delivers the data asked for:

- bad input: 400, and Monid is not called;
- nothing found (the provider's 404, or an empty answer): 404;
- the provider refused the input: 422;
- the provider or Monid failed: 502; Monid too slow: 504 (the wrapper
  answers by 16 s, inside the seller's 18 s; Monid's profile runs took 5 to
  11 s on 16 December 2026);
- Monid refused the key, the balance is too low, a workspace budget or cap
  blocked the run, or too many runs at once: 503.

In every one of those the sale is cancelled and the buyer is not charged.
Monid may still have charged us for the run; the log line shows it.

### The Monid key

Read from `MONID_API_KEY` in the environment of the process that runs the
wrapper, and nowhere else. It is sent to api.monid.ai in the
`Authorization` header only, never written to a file, a log line, an error
or an answer; log lines are redacted against it as a second guard. The
wrapper refuses to start without it, and refuses to start beside
`EVM_PRIVATE_KEY`. The seller never sees it.

### Monid spending

Every run logs one JSON line: the route, the Monid endpoint, the run id,
the result, the cost, the time taken, and the running totals. Unpaid
requests never reach the wrapper, so they cost nothing. Set a workspace
budget on https://app.monid.ai as a hard cap as well.

## Run it yourself

Node 22.18 or later. You need a Monid account and API key, and an address
to be paid at.

```powershell
npm test
```

1. In one terminal, the wrapper (type your own key there; it is not saved):

   ```powershell
   $env:MONID_API_KEY = '<your Monid key>'; npm start
   ```

2. Copy `seller/seller.example.json` to a config of your own and fill in
   `payTo` (your address) and `refunds.contact`. `seller/seller.json` is the
   live site's; it names Base Sepolia, and the live server sets the network
   itself (see "Host it").

3. In another terminal, Anchor's seller in front of the wrapper:

   ```powershell
   npx @withanchor/cli@beta sell start --config seller/my-seller.json
   ```

   `@withanchor/cli@beta` is Anchor 0.2.0-beta.0, on npm since 18 December
   2026. From a checkout of https://github.com/withanchor/anchor the same
   command is
   `node packages/cli/src/main.ts sell start --config C:\path\to\seller\my-seller.json`.

The sales ledger is written beside the config (`*.ledger.jsonl`,
git-ignored). `sell earnings` and `sell receipt <sale>` take the same
`--config`.

To buy from your own copy with Anchor, on Base Sepolia as the example
config has it (a test wallet, a signed spending rule and the signer; see
https://withanchor.dev/docs/):

```powershell
npx @withanchor/cli@beta fetch "http://127.0.0.1:4021/v1/tiktok/profile?handle=tiktok" --max 0.01
```

or with any x402 v2 client, such as Coinbase's `@x402/fetch`.

The example config uses x402.org's facilitator, Anchor's default on test
networks. The live site uses PayAI: on 16 December 2026 x402.org's only
Base Sepolia sender was out of gas and settled nothing
(`docs/live-test.md`).

## Host it

The seller confirms each sale on the chain after it answers and keeps the
ledger on disk, so it needs an always-on process and a disk, not a
serverless function. `docs/hosting.md` has the live setup and a simpler
plan with one small server and Caddy.

- `deploy/compose.yml` runs three containers: the wrapper on a private
  network, the seller (built from Anchor's public repository at a fixed
  commit, its config and ledger on a volume), and the static page in
  `site/`.
- `deploy/traefik-anchor-social.yml` sends `/v1` and `/health` to the
  seller and everything else to the page, over HTTPS.
- `deploy/set-monid-key.sh` lets the owner paste the Monid key into a
  hidden prompt on the server; it lands in a root-only file read by the
  wrapper's container alone.
- `SELLER_NETWORK=base-mainnet` switches the seller to real funds on Base;
  left empty, it sells on Base Sepolia, as `seller/seller.json` says. The
  live server has set it since 21 December 2026, in a `.env` beside
  `deploy/compose.yml` that is kept on the server and not in this
  repository.

## Receipts

Run on 16 December 2026, each delivered and confirmed at the finalised
block. The full record, failed tries included, is in `docs/live-test.md`.

| Network | Money | Block | Transaction |
|---|---|---|---|
| Base | 0.01 USDC, real, from the owner's wallet to the owner's own address | 71313255 | [`0xf64990ca…d484`](https://basescan.org/tx/0xf64990ca7ec2b7db103c56f7b8a398567230d0c7866cb4aaf4070e7e6757d484) |
| Base Sepolia | 0.01 test USDC, official x402 client | 72574004 | [`0x964cc3ae…ec13`](https://sepolia.basescan.org/tx/0x964cc3ae394b41abd3fef15b09df26c6c11cd113e8d1bf8d45dc792fc448ec13) |
| Base Sepolia | 0.01 test USDC, Anchor's fetch through the signer | 72574537 | [`0xc5831beb…78fc`](https://sepolia.basescan.org/tx/0xc5831bebd6f0d7100a044dddf6376edb1f440235f4ae9099accdaf9779b878fc) |

On that day the live site ran on Base Sepolia. The Base sale was a test of
the real-funds path, with the seller switched to Base for it and back.
Since 21 December 2026 the live site sells on Base, for real USDC.

## Open question: Monid's terms

We could not find terms from Monid that say whether its data may be resold,
and no answer from Monid (support@monid.ai) is recorded here. Until
21 December 2026 this example sold on Base Sepolia, with test USDC only;
since then the live site sells for real USDC on Base. If you build on it,
check your own data source's terms before you charge real money.

## Layout

```
src/        the wrapper: routes, Monid client, HTTP server
test/       offline tests against a fake Monid
seller/     Anchor seller configs: the example and the live one
deploy/     containers, Traefik routes, the key script
site/       the landing page at social.withanchor.dev
docs/       hosting, the live tests, the landing page's text
```

## Licence

Apache License 2.0; see `LICENSE` and `NOTICE`.

Not affiliated with TikTok, Monid or Litescrape.
