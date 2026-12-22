# The portfolio file

*Export* on the portfolio page saves `market-pulse-portfolio-<date>.json`, and *Import* reads it. It is
UTF-8 JSON, meant to be readable and editable by hand.

```json
{
  "format": "market-pulse-portfolio",
  "version": 1,
  "exportedAt": "2026-12-22T12:00:00.000Z",
  "holdings": [
    {
      "id": "mb1x2c3d4e5f6g7h",
      "coin": {
        "id": "bitcoin",
        "name": "Bitcoin",
        "symbol": "btc",
        "image": "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png"
      },
      "amount": 0.5,
      "paid": 40000,
      "currency": "usd"
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | Always `market-pulse-portfolio`. |
| `version` | yes | The number `1`. It goes up when an older reader would misunderstand the file. |
| `exportedAt` | no | When the file was made (ISO 8601). Only shown before importing. |
| `holdings` | yes | 1 to 100 purchases. |
| `holdings[].coin.id` | yes | CoinGecko's id of the coin, up to 200 characters, without spaces or commas. Prices are looked up by it. |
| `holdings[].coin.name`, `symbol` | no | Shown to people. Without a name, the id is shown. Cut at 200 and 20 characters. |
| `holdings[].coin.image` | no | Used only if it is an `https` address on `coingecko.com`, so a file cannot make the page contact another server. |
| `holdings[].amount` | yes | A number above 0: how much of the coin is held. |
| `holdings[].paid` | yes | A number, 0 or more: what the whole amount cost. |
| `holdings[].currency` | yes | The currency of `paid`: `usd`, `eur` or `czk`. |
| `holdings[].id` | no | Recognises the same holding later. A missing, repeated or too long one is replaced. |

Amounts must be JSON numbers (`0.5`, not `"0.5"` or `0,5`) from 1e-18 to 1e15. Unknown fields are ignored.

## What importing does

1. The whole file is checked first. A file over 1 MB, one that isn't JSON or isn't this format, a newer
   version, and more than 100 holdings are refused with the reason. Entries that can't be read are listed
   with their position and left out; the rest can still be imported.
2. A dialog shows what would happen. Nothing changes until it is confirmed.
   - **Add to my portfolio** adds the entries that aren't there yet. An entry is already there if a holding
     has the same `id`, or the same coin, amount, sum and currency. If the numbers under one `id` differ,
     yours stay. Importing one file twice therefore adds nothing the second time.
   - **Replace my portfolio** removes the current holdings and puts the file's in their place.
3. *Undo* brings the previous holdings back exactly. It is offered until you close it, change a holding
   (also in another tab), or close or reload the page.
