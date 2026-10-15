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

    """
    A file the signed-in person attached to an assistant chat: a picture, PDF, spreadsheet or document. It belongs to that
    chat, and only that person and the chat's assistant can open it. It isn't in the store's media library until it's saved
    with saveAssistantFileAsAsset.
    """
    type AssistantFile {
        """
        The file's ID, the id listed for it among the chat's attached files.
        """
        id: ID!
        """
        The file name it was attached with.
        """
        name: String!
        """
        Its type, such as image/jpeg or application/pdf.
        """
        mimeType: String!
        """
        Its size in bytes.
        """
        size: Int!
        """
        Where the person's browser and the chat's assistant read its content.
        """
        url: String!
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
        """
        Attaches a file to an assistant chat in the selected store: pictures (PNG, JPEG, GIF, WebP) up to 3.75 MB, and PDF,
        CSV, text, Markdown, Word and Excel files up to 4.5 MB; at most 30 an hour per person.
        """
        uploadAssistantFile(
            """
            The chat the file belongs to.
            """
            conversation: String!
            """
            The file, sent as a multipart GraphQL upload.
            """
            file: Upload!
        ): AssistantFile!
        """
        Adds a picture or PDF attached to this chat to the store's media library, and returns the new asset. Attach it to a
        product with updateProduct (featuredAssetId, assetIds).
        """
        saveAssistantFileAsAsset(
            """
            The attached file's ID.
            """
            id: ID!
        ): Asset!
    }
`;
