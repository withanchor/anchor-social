# Live test, Base Sepolia, 2026-12-16

Test network and test USDC only. Owner's go-ahead in session, for two paid
`GET /v1/tiktok/profile?handle=tiktok` requests. Seller: Anchor's
`sell start --config seller/seller.json` (withanchor/anchor at `ad84f25`),
paid to `0xA3b74f01364e8456e4a5128707AC76cc16F6393F`, `authorization` flow,
default limits.

## Runs

| Run | Buyer | Facilitator | Result | Transaction | Sale |
|---|---|---|---|---|---|
| A1, first try | official x402 client (`@x402/core` + `@x402/evm exact`), test wallet `0x9F94…7d09` | x402.org | verified, API delivered, settle answered `invalid_exact_evm_transaction_failed`; sale `unknown`, then failed at the finalised block, authorisation expired unused. Nothing moved, buyer not charged | none | `sale_4e364f6358bff89c57356c0972965517` |
| A1 | same | PayAI | delivered, HTTP 200, 2525 bytes; confirmed at the finalised block (block 72574004) | `0x964cc3ae394b41abd3fef15b09df26c6c11cd113e8d1bf8d45dc792fc448ec13` | `sale_6f52787ca3c398b45ebc57f7f2403b76` |
| A2 | Anchor `fetch` via the owner's signer (`0x4657…6657`), rule `pol_social` v1 (0.01 a payment, 0.02 in all, this address only, 1 day) | PayAI | delivered, HTTP 200, 2523 bytes; buyer ledger `completed`; confirmed at the finalised block (block 72574537) | `0xc5831bebd6f0d7100a044dddf6376edb1f440235f4ae9099accdaf9779b878fc` | `sale_1d3d1fca00d1daed1852c1507f87aa39` |

Why the facilitator changed: x402.org's only Base Sepolia sender,
`0xd407e409E34E0b9afb99EcCeb609bDbcD5e7f1bf`, held about 0.0000005 ETH and
had sent no transaction in the hour before 15:55 UTC. PayAI's sender
`0xc6699d2a…cB63` had settled 5 in that hour. The owner chose PayAI.

## Seller's records

`sell earnings`: 2 sales, 0.02 USDC, both `GET /v1/tiktok/profile`; none
uncounted. `sell receipt` was issued for both confirmed sales (delivered
yes, refunded no). `ledger check`: 3 sales, 1 failed, 2 confirmed, none
open; clean.

## Monid

Three runs of `litescrape /tiktok/profile`, all `COMPLETED`, provider 200,
$0.00015 each, $0.00045 in all: `01M9ZRZT686XSD8SBQM7CYCEYS` (A1 first
try, paid by us, not by the buyer), `01M9ZS5QWTAPB465AYFM2FQCDV` (A1),
`01M9ZS8X05ZBERVC17CB4MJW3E` (A2). Workspace balance after: $0.96.

# Real funds, Base mainnet, 2026-12-16

One payment of 0.01 USDC, with the owner's go-ahead for that one payment:
from the signer wallet `0x125DeF1DEA3D1341c72aCD520A28Ff7dfeCF1084` to the
owner's own address `0xA3b74f01364e8456e4a5128707AC76cc16F6393F`, through
the payment server, the signer and PayAI. The live seller was switched to
`base-mainnet` for the test (`SELLER_NETWORK=base-mainnet`) and back to
Base Sepolia afterwards.

| Try | Payment | What happened | Money |
| --- | --- | --- | --- |
| 1 | `45c2aca7` | seller refused: `authorization_expires_too_soon` (it needed 55 s of the 60 s; the buyer's clock was about 5 s slow) | none; failed at the finalised block |
| 2 | `f5ae0bf9` | signer refused: try 1's signature still counted against rule `pol_social_base` | none |
| 3 | `292b9b8f` | rule `pol_social_base2`; verified, but Monid's run took longer than the API's 10 s deadline: 504, not settled | none; failed at the finalised block |
| 4 | `9d2e36ba` | rule `pol_social_base3`, `?handle=khaby.lame`, timings 14/16/18 s (`abfe58d`), clock synced; verified, Monid answered in 11.3 s, settled | 0.01 USDC moved |

Try 4's transaction:
`0x32c9990c865bcfdfe59aca31643be2092858021c65b71ca0d9e84aa7316a2ce8`,
Base block 71291605 (19:18:16Z), status success, one USDC `Transfer` of
10000 from the signer wallet to the seller's address.

The buyer got no data. PayAI returned the transaction hash about 0.5 s
before the block was made; the seller read the receipt once, found none,
and answered 402 `settlement_unconfirmed` without the answer. This is a
seller bug in Anchor (the in-request receipt read does not wait), not in
this wrapper. At the finalised block both sides agree:

- payment server: `9d2e36ba` `completed`, source `verified` (19:35:42Z);
  tries 1 to 3 `failed`. Wallet 4.78 → 4.77 USDC.
- seller: `sale_34f3077888dddecad17a7091c6f11b79` `confirmed` with
  `delivery_failed`; `sell earnings` lists it under "counted above, and
  nothing was delivered: owed a delivery or a refund". As the buyer and
  the seller are the same person, no refund is owed.

Lessons: Monid's profile runs took 5 to 11 s (runs `01M9ZRZT…`,
`01M9ZS5Q…`, `01M9ZS8X…`, `01MA0442…`, `01MA04MN…`), so the API now gives
Monid 14 s; a buyer's clock that runs slow eats into the 60 s window; and a
signature that expired unused still counts against the signer's rule
total, so a failed try needs a new rule.

# After the receipt fix, Base Sepolia, 2026-12-16

The seller rebuilt from withanchor/anchor `14783f8` (PR 17: the in-request
check waits for the settlement receipt), on Base Sepolia, test USDC only.
Buyer: Anchor's `examples/live/pay.ts` with the test wallet
`0x9F94…7d09`, `RESOURCE_URL=https://social.withanchor.dev/v1/tiktok/profile?handle=charlidamelio`.

- Buyer: payment `07c9c424` `completed`, source `verified`, delivered yes.
- Seller: `sale_7679a3e2491cadb194171b1b330d5893` received 20:16:29.7Z,
  verified 30.1, settling 36.5 (Monid run `01MA07ZMNBVEKWS1ZH8972QHYP`,
  6.3 s), claimed 37.18, transfer seen 37.61, delivered 37.61: HTTP 200.
- Chain: `0x56a591352599d0b91ae63ae9231c19c97f151e1e3520883c0aeced1a82e6c3f1`,
  block 72651642, status success, one USDC `Transfer` of 10000 from
  `0x9F94…7d09` to `0xA3b7…393F`.

The seller saw the transfer 0.4 s after PayAI's answer. Its log does not
say how many receipt reads that took, so this run shows the fixed seller
delivering end to end, not the wait itself; the wait is covered by the
tests in PR 17.

# Real funds again, Base mainnet, 2026-12-16

With the fixed seller (`14783f8`) and the owner's go-ahead for one payment
of 0.01 USDC from `0x125D…1084` to `0xA3b7…393F`, under the new rule
`pol_social_base4`. The live seller was switched to `base-mainnet` for the
test and back to Base Sepolia once both sides had confirmed.

- Buyer (payment server): payment `ff448b82` for
  `/v1/tiktok/profile?handle=mrbeast`, delivered 2191 bytes, `completed`
  with source `verified` at the finalised block (21:00:39Z). Wallet 4.77 →
  4.76 USDC.
- Seller: `sale_c8d171913158e1ddbe17d9f9b59b375c` received 20:30:16.1Z,
  verified 16.6, settling 25.7 (Monid run `01MA08RW2TN0P48GYCTE11C7Y0`,
  9.0 s), claimed 26.55, transfer seen 27.39, delivered 27.39: HTTP 200;
  `confirmed` at the finalised block. `sell earnings` on Base: 2 sales,
  0.02 USDC, of which `sale_34f3…6f11b79` (the first, before the fix) is
  listed as paid with nothing delivered.
- Chain: `0xf64990ca7ec2b7db103c56f7b8a398567230d0c7866cb4aaf4070e7e6757d484`,
  Base block 71313255, status success, one USDC `Transfer` of 10000 from
  `0x125D…1084` to `0xA3b7…393F`.

The seller saw the transfer 0.84 s after PayAI's answer and delivered.
Real funds spent across the day's Base tests: 0.02 USDC, both to the owner's
own address.
