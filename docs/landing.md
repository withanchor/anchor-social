# Landing page: the text (built as site/index.html; not deployed)

The address is social.withanchor.dev (owner, 2026-12-16).

---

## TikTok data, paid per request

Public TikTok profiles, posts, captions and the trending feed, as clean
JSON. No account, no API key, no subscription: each request pays for
itself, 0.01 USDC, over x402.

**Real money.** Since 21 December 2026 this runs on Base, for real USDC:
each paid call costs 0.01 USDC of real money. Test USDC does not pay it,
and a payment on a blockchain is final.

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

Because the money is real, the buyer needs a real-funds setup: a wallet
made for real funds, a rule that names this API's address, the signer, and
Anchor's payment server, which your agent pays through. A test wallet does
not pay it, and `fetch` pays on test networks only. The guide:
https://withanchor.dev/docs/mainnet/. The payment server never pays more
than 0.10 USDC a payment or 2.00 USDC in total.

To read the price, paying nothing:

```bash
npx @withanchor/cli@beta quote 'https://social.withanchor.dev/v1/tiktok/profile?handle=tiktok' --network base-mainnet
```

**Beta.** `@beta` is Anchor 0.2.0-beta.0, due on npm around 18 December
2026. Until then it runs from a checkout of
https://github.com/withanchor/anchor.

### Pay with any x402 client

The answer to an unpaid request carries a standard x402 v2
`PAYMENT-REQUIRED` header: scheme `exact`, network `eip155:8453` (Base),
asset USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`), amount `10000`
(0.01 USDC), to `0xA3b74f01364e8456e4a5128707AC76cc16F6393F`, valid for up
to 60 s (read on 21 December 2026). Any x402 client that speaks v2 and
holds USDC on Base can pay it, such as Coinbase's `@x402/fetch`.

### Receipts and refunds

Every sale is recorded and confirmed on the chain. For a receipt, or if a
delivered answer was empty or wrong, ask through https://withanchor.dev
within 7 days, with your payment's transaction hash; a wrong or empty
answer is refunded in full.

### The small print

- Real USDC on Base since 21 December 2026. Before that, Base Sepolia and
  test USDC.
- Data comes from public TikTok pages through a third-party data provider;
  fields may change. Not affiliated with TikTok.
- Limits: 120 requests a minute per address, 60 paid requests a minute per
  wallet.

Built with Anchor: https://withanchor.dev
