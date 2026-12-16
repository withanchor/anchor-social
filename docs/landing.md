# Landing page: the text (built as site/index.html; not deployed)

The address is social.withanchor.dev (owner, 2026-12-16).

---

## TikTok data, paid per request

Public TikTok profiles, posts, captions and the trending feed, as clean
JSON. No account, no API key, no subscription: each request pays for
itself, 0.01 USDC, over x402.

**Test network only.** This runs on Base Sepolia with test USDC, which
has no value. Get some free at https://faucet.circle.com (network Base
Sepolia). No real money moves.

### What you can ask for

| Request | What comes back | Price |
|---|---|---|
| `GET /v1/tiktok/profile?handle=tiktok` | a public profile and its statistics (or `user_id=`) | 0.01 USDC |
| `GET /v1/tiktok/video?url=<tiktok link>` | one video or photo post, its media and metrics (or `video_id=`) | 0.01 USDC |
| `GET /v1/tiktok/transcript?url=<tiktok link>` | the post's captions, with timed segments; optional `language=eng-US` | 0.01 USDC |
| `GET /v1/tiktok/trending?count=10` | a page of TikTok's trending feed, 1 to 35 posts | 0.01 USDC |
| `GET /v1` | the list of routes | free |

### You pay only for an answer

A request without payment gets `402 Payment Required`, with the price and
where it goes. Your payment is checked first, then the data is fetched,
and the payment is settled only if the data came back. Bad input, nothing
found, or a failure on our side: you get the error and are not charged.

### Pay with Anchor

Anchor, the open-source payments engine, pays under a spending rule you
sign: a price cap per request, a total, one recipient.

```bash
npx @withanchor/cli@beta fetch 'https://social.withanchor.dev/v1/tiktok/profile?handle=tiktok' --max 0.01
```

Setting up a buyer (a test wallet, a rule, the signer) takes a few
minutes: https://withanchor.dev/docs/

**Beta.** `@beta` is Anchor 0.2.0-beta.0, due on npm around 18 December
2026. Until then it runs from a checkout of
https://github.com/withanchor/anchor.

### Pay with any x402 client

The answer to an unpaid request carries a standard x402 v2
`PAYMENT-REQUIRED` header: scheme `exact`, network `eip155:84532` (Base
Sepolia), asset USDC, amount `10000` (0.01 USDC). Any x402 client that
speaks v2 can pay it, such as Coinbase's `@x402/fetch`.

### Receipts and refunds

Every sale is recorded and confirmed on the chain. For a receipt, or if a
delivered answer was empty or wrong, ask through https://withanchor.dev
within 7 days, with your payment's transaction hash; a wrong or empty
answer is refunded in full.

### The small print

- Test network only, until further notice.
- Data comes from public TikTok pages through a third-party data provider;
  fields may change. Not affiliated with TikTok.
- Limits: 120 requests a minute per address, 60 paid requests a minute per
  wallet.

Built with Anchor: https://withanchor.dev
