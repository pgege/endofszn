import gql from 'graphql-tag';

export const assistantAdminApiExtensions = gql`
    """
    A kind of change the signed-in person allowed the assistant to make for the rest of a chat, in one store.
    """
    type AssistantApproval {
        """
        The approval's ID, for revokeAssistantApproval.
        """
        id: ID!
        """
        What the approval covers, such as "catalog changes in Summit Outfitters".
        """
        label: String!
        """
        When it stops applying: 12 hours after it was given.
        """
        expiresAt: DateTime!
    }

    extend type Query {
        """
        The changes the signed-in person allowed the assistant to make for the rest of the given chat, which still apply.
        """
        assistantApprovals(conversation: String!): [AssistantApproval!]!
    }

    extend type Mutation {
        """
        Stops a change the signed-in person allowed for a chat, so the next change of that kind asks again.
        """
        revokeAssistantApproval(id: ID!): Boolean!
    }
`;
