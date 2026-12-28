---
name: team-and-roles
description: Use to invite someone to the store, change a member between owner and staff, remove a member or cancel an invitation. Owners only.
metadata:
  title: Team and roles
  audiences: [merchant]
---

## Who's on the team

```graphql
query Team {
  storeTeam {
    members { administratorId name emailAddress role isYou }
    invitations { id emailAddress role expired }
  }
}
```

Owners do everything, including the store's details and its team. Staff run the catalogue, orders and customers.

## Invite

```graphql
mutation Invite {
  inviteStoreMember(input: { emailAddress: "sam@example.com", role: STAFF }) { id emailAddress role }
}
```

They get an email and join when they accept. Cancel an invitation with `revokeStoreInvitation(id: "...")`.

## Change a role or remove someone

```graphql
mutation ChangeRole {
  updateStoreMemberRole(input: { administratorId: "5", role: OWNER }) { administratorId name role }
}
```

```graphql
mutation Remove {
  removeStoreMember(administratorId: "5")
}
```

- A store always keeps at least one owner, so the last owner can't be removed or made staff.
- Ask with ask_user before removing someone, naming them.
