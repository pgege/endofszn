import gql from 'graphql-tag';

export const teamAdminApiExtensions = gql`
    """
    A role a person can hold in a store.
    """
    enum StoreMemberRole {
        """
        Everything in the store, including its details and team (the ManageStore permission).
        """
        OWNER
        """
        Day-to-day work: catalog, orders, customers, promotions and stock. Shipping and payment methods are read-only,
        and the store's details and team are out of reach.
        """
        STAFF
    }

    """
    Someone on the selected store's team.
    """
    type StoreMember {
        """
        The member's administrator ID.
        """
        administratorId: ID!
        """
        The member's name.
        """
        name: String!
        """
        The email address the member signs in with.
        """
        emailAddress: String!
        """
        The member's role in this store.
        """
        role: StoreMemberRole!
        """
        Whether this member is the signed-in administrator.
        """
        isYou: Boolean!
    }

    """
    An invitation to join the selected store's team. The invitee joins by signing in with the invited email address
    before the invitation expires.
    """
    type StoreInvitation {
        """
        The invitation's ID.
        """
        id: ID!
        """
        The invited email address.
        """
        emailAddress: String!
        """
        The role the invitee gets on joining.
        """
        role: StoreMemberRole!
        """
        The name of whoever last sent the invitation.
        """
        invitedBy: String!
        """
        When the invitation was last sent.
        """
        sentAt: DateTime!
        """
        When the invitation stops working.
        """
        expiresAt: DateTime!
        """
        Whether the invitation has expired. Inviting the same email again sends it again.
        """
        expired: Boolean!
        """
        The link the invitee opens to sign in and join, for sharing it another way than the email.
        """
        link: String!
    }

    """
    The selected store's team.
    """
    type StoreTeam {
        """
        The store's owners and staff.
        """
        members: [StoreMember!]!
        """
        Invitations that haven't been accepted or revoked, including expired ones, most recently sent first.
        """
        invitations: [StoreInvitation!]!
    }

    input InviteStoreMemberInput {
        """
        The invitee's email address. They join by signing in with it.
        """
        emailAddress: String!
        """
        The role they get on joining.
        """
        role: StoreMemberRole!
    }

    input UpdateStoreMemberRoleInput {
        """
        The member's administrator ID (StoreMember.administratorId).
        """
        administratorId: ID!
        """
        The member's new role.
        """
        role: StoreMemberRole!
    }

    extend type Query {
        """
        The selected store's members and open invitations. Needs the ManageStore permission, which the store's owners hold.
        """
        storeTeam: StoreTeam!
    }

    extend type Mutation {
        """
        Invites someone to the selected store's team by email, as an owner or staff, and emails them a link. They join
        when they next sign in with that email address, within 7 days. Inviting an email address that already has an
        open invitation sends it again, with the given role and a new 7-day expiry. Needs the ManageStore permission.
        """
        inviteStoreMember("The email address and role to invite." input: InviteStoreMemberInput!): StoreInvitation!
        """
        Revokes an open invitation, so signing in with its email address no longer joins the store.
        Needs the ManageStore permission.
        """
        revokeStoreInvitation("The invitation's ID." id: ID!): StoreInvitation!
        """
        Changes a member's role. A store always keeps at least one owner. The change applies from the member's next
        request. Needs the ManageStore permission.
        """
        updateStoreMemberRole("The member and their new role." input: UpdateStoreMemberRoleInput!): StoreMember!
        """
        Removes a member from the selected store's team. They keep their account and any other stores. A store always
        keeps at least one owner. The change applies from the member's next request. Needs the ManageStore permission.
        """
        removeStoreMember("The member's administrator ID." administratorId: ID!): Boolean!
    }
`;
