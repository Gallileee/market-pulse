# The portfolio file

*Export* on the portfolio page saves `market-pulse-portfolio-<date>.json`, and *Import* reads it. It is
UTF-8 JSON, meant to be readable and editable by hand.

```json
{
  "format": "market-pulse-portfolio",
  "version": 2,
  "exportedAt": "2026-12-24T12:00:00.000Z",
  "trades": [
    {
      "id": "mb1x2c3d4e5f6g7h",
      "side": "buy",
      "coin": {
        "id": "bitcoin",
        "name": "Bitcoin",
        "symbol": "btc",
        "image": "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png"
      },
      "amount": 0.5,
      "total": 40000,
      "fee": 25,
      "currency": "usd",
      "date": "2026-03-14"
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | Always `market-pulse-portfolio`. |
| `version` | yes | The number `2`, or `1` for the older form below. It goes up when an older reader would misunderstand the file. |
| `exportedAt` | no | When the file was made (ISO 8601). Only shown before importing. |
| `trades` | yes | 1 to 500 purchases and sales of up to 100 coins, in any order. |
| `trades[].side` | yes | `buy` or `sell`. |
| `trades[].coin.id` | yes | CoinGecko's id of the coin, up to 200 characters, without spaces or commas. Prices are looked up by it. |
| `trades[].coin.name`, `symbol` | no | Shown to people. Without a name, the id is shown. Cut at 200 and 20 characters. |
| `trades[].coin.image` | no | Used only if it is an `https` address on `coingecko.com`, so a file cannot make the page contact another server. |
| `trades[].amount` | yes | A number above 0: how much of the coin was bought or sold. |
| `trades[].total` | yes | A number, 0 or more: what was paid or received for the whole amount, without the fee. |
| `trades[].fee` | no | A number, 0 or more, in the same currency. |
| `trades[].currency` | yes | `usd`, `eur` or `czk`. |
| `trades[].date` | for sales | The day as `YYYY-MM-DD`, from 2009 on and not in the future. A purchase may leave it out or have `null`; it then counts as the oldest. |
| `trades[].id` | no | Recognises the same transaction later. A missing, repeated or too long one is replaced. |

Numbers must be JSON numbers (`0.5`, not `"0.5"` or `0,5`) from 1e-18 to 1e15, or 0 where allowed. Unknown
fields are ignored.

## Version 1

Older exports have `"version": 1` and a list called `holdings`. Each entry has `id`, `coin`, `amount`, `paid`
and `currency`, and is read as a purchase with `paid` as its `total`, no fee and no day.

## What importing does

1. The whole file is checked first. A file over 1 MB, one that isn't JSON or isn't this format, a newer
   version, and more than 500 transactions or 100 coins are refused with the reason. Entries that can't be read are listed
   with their position and left out; the rest can still be imported.
2. A dialog shows what would happen. Nothing changes until it is confirmed.
   - **Add to my portfolio** adds the entries that aren't there yet. An entry is already there if a
     transaction has the same `id`, or is the same in everything else. If the numbers under one `id` differ,
     yours stay. Importing one file twice therefore adds nothing the second time.
   - If the result has sales of more than was held on their day, the dialog says how many. They are kept, marked
     and not counted.
   - **Replace my portfolio** removes the current transactions and puts the file's in their place.
3. *Undo* brings the previous transactions back exactly. It is offered until you close it, change a transaction
   (also in another tab), or close or reload the page.
