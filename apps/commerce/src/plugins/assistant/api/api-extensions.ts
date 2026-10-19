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
        Adds a picture or PDF from this chat (attached, or made with generatePicture or editPicture) to the store's media
        library, and returns the new asset. Give productId, variantId or collectionId to put the picture on that item in the
        same step: as its main picture, or added at the end of its pictures when featured is false. Without one, attach it
        later with updateProduct (featuredAssetId, assetIds).
        """
        saveAssistantFileAsAsset(
            """
            The chat file's ID.
            """
            id: ID!
            """
            A product to put the picture on.
            """
            productId: ID
            """
            A variant to put the picture on.
            """
            variantId: ID
            """
            A collection to put the picture on.
            """
            collectionId: ID
            """
            With an item: true makes it the item's main picture and first in its pictures; false adds it at the end.
            """
            featured: Boolean = true
        ): Asset!
    }
`;
