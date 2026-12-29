---
name: customers-and-their-orders
description: Use to find a customer, see what they ordered and how much they spent, or add a note to their record.
metadata:
  title: Customers and their orders
  audiences: [merchant]
---

## Find them

```bash
eos customers list --filter '{"emailAddress":{"contains":"mira"}}' --take 20 --fields "id firstName lastName emailAddress phoneNumber"
```

Filter by `lastName` or `firstName` the same way.

## What they ordered

```bash
eos customers get --id 7 --json --fields "firstName lastName emailAddress orders { totalItems items { id code state orderPlacedAt totalWithTax currencyCode } }" > ~/work/customer-7.json
jq '.orders.items | sort_by(.orderPlacedAt) | reverse | .[:20]' ~/work/customer-7.json
```

- For "how much have they spent", add up `totalWithTax`, leaving out cancelled orders and the cart they haven't placed (no `orderPlacedAt`).

## Notes

```bash
eos notes add-to-customer --input '{"id":"7","note":"Prefers delivery after 5pm","isPublic":false}' --fields id
```

- Customers belong to the store: never share their details with anyone outside it, and don't change their email address or password.
