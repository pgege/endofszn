---
name: team-and-roles
description: Use to invite someone to the store, change a member between owner and staff, remove a member or cancel an invitation. Owners only.
metadata:
  title: Team and roles
  audiences: [merchant]
---

## Who's on the team

```bash
eos store-team --fields "members { administratorId name emailAddress role isYou } invitations { id emailAddress role expired }"
```

Owners do everything, including the store's details and its team. Staff run the catalogue, orders and customers.

## Invite

```bash
eos store-members invite --input '{"emailAddress":"sam@example.com","role":"STAFF"}' --fields "id emailAddress role"
```

They get an email and join when they accept. Cancel an invitation with `eos store-invitations revoke --id <invitation id>`.

## Change a role or remove someone

```bash
eos store-member-roles update --input '{"administratorId":"5","role":"OWNER"}' --fields "administratorId name role"
eos store-members remove --administrator-id 5
```

- A store always keeps at least one owner, so the last owner can't be removed or made staff.
- Ask with ask_user before removing someone, naming them.
