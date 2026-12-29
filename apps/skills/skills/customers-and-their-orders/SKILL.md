---
name: customers-and-their-orders
description: Use to find a customer, see what they ordered and how much they spent, or add a note to their record.
metadata:
  title: Customers and their orders
  audiences: [merchant]
---

## Find them

```graphql
query FindCustomer {
  customers(options: { filter: { emailAddress: { contains: "mira" } }, take: 20 }) {
    totalItems
    items { id firstName lastName emailAddress phoneNumber }
  }
}
```

Filter by `lastName` or `firstName` the same way.

## What they ordered

```graphql
query CustomerOrders {
  customer(id: "7") {
    firstName lastName emailAddress
    orders(options: { sort: { orderPlacedAt: DESC }, take: 20 }) {
      totalItems
      items { id code state orderPlacedAt totalWithTax currencyCode }
    }
  }
}
```

- For "how much have they spent", add up `totalWithTax`, leaving out cancelled orders and the cart they haven't placed (no `orderPlacedAt`).

## Notes

```graphql
mutation Note($input: AddNoteToCustomerInput!) {
  addNoteToCustomer(input: $input) { id }
}
```

with `{ "input": { "id": "7", "note": "Prefers delivery after 5pm", "isPublic": false } }`.

- Customers belong to the store: never share their details with anyone outside it, and don't change their email address or password.
