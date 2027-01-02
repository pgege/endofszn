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
        Where its content is read, by the person's browser or the assistant's computer (eos files get). The assistant's
        model never gets the file itself.
        """
        url: String!
        """
        uploading until completeAssistantFileUpload, then ready.
        """
        status: String!
        """
        When it was put in the chat.
        """
        attachedAt: DateTime!
        """
        Who put it there: person (attached it) or assistant (made it, or added it from its computer).
        """
        attachedBy: String!
        """
        The first words of the chat message the person attached it with; null for files the assistant made.
        """
        message: String
        """
        The store picture (Asset) it was added to the store as, if it was; the file itself stays in the chat.
        """
        assetId: ID
    }

    "A part of a file to upload, with the URL to PUT its bytes to."
    type AssistantFileUploadPart {
        number: Int!
        url: String!
    }

    "Where to upload a chat file: PUT each part (partSize bytes, the last one smaller), then completeAssistantFileUpload."
    type AssistantFileUpload {
        file: AssistantFile!
        "Pass back to completeAssistantFileUpload; null for a single-part upload."
        uploadId: String
        partSize: Int!
        parts: [AssistantFileUploadPart!]!
    }

    input AssistantFileUploadedPart {
        "The part's number, as startAssistantFileUpload gave it."
        number: Int!
        "The ETag header the PUT answered with."
        etag: String!
    }

    """
    Work running in the background of an assistant chat's computer: a command the assistant started with tasks start,
    or the checks and preview a push of a design started. It ends by itself; its result starts the assistant's next turn.
    """
    type AssistantTask {
        "The task's number in the chat (what the assistant's tasks command shows)."
        number: Int!
        "command (started by the assistant) or checks (a push's checks and preview)."
        kind: String!
        "What it is, in the person's words."
        label: String!
        "When it started."
        startedAt: DateTime!
    }

    extend type Query {
        """
        What's running in the background of one of the signed-in person's assistant chats, oldest first.
        """
        assistantTasks(
            "The chat."
            conversation: String!
        ): [AssistantTask!]!
        """
        The files in an assistant chat, oldest first: what the person attached and what the assistant made or added. The
        assistant sees its own chat's files; a person names the chat.
        """
        assistantFiles(
            "The chat whose files to list; ignored for the assistant, which always sees its own chat."
            conversation: String
        ): [AssistantFile!]!
        """
        One file in an assistant chat, by its ID. Its url downloads the content; null when there is no such file in the
        chat, or it belongs to someone else.
        """
        assistantFile(
            "The chat file's ID, as assistantFiles or the chat lists it."
            id: ID!
        ): AssistantFile
        """
        The changes the signed-in person allowed the assistant to make for the rest of the given chat, which still apply.
        """
        assistantApprovals(
            "The chat to list approvals for."
            conversation: String!
        ): [AssistantApproval!]!
    }

    extend type Mutation {
        """
        Stops a change the signed-in person allowed for a chat, so the next change of that kind asks again.
        """
        revokeAssistantApproval(
            "The approval's ID, from assistantApprovals."
            id: ID!
        ): Boolean!
        """
        Stops everything running in the background of one of the signed-in person's assistant chats (commands, checks
        and previews), and drops results still waiting for the assistant: none of them starts a turn. Returns the
        numbers of the tasks it stopped.
        """
        stopAssistantTasks(
            "The chat."
            conversation: String!
        ): [Int!]!
        """
        Starts attaching a file to an assistant chat in the selected store: pictures (PNG, JPEG, GIF, WebP), PDF, CSV,
        text, Markdown, Word and Excel files, and zip archives, up to 500 MB each; at most 30 an hour per person, within the store's storage
        for chat files. The browser uploads the bytes straight to storage with the returned URLs, then calls
        completeAssistantFileUpload.
        """
        startAssistantFileUpload(
            """
            The chat the file belongs to.
            """
            conversation: String!
            """
            The file's name, with its extension.
            """
            name: String!
            """
            Its size in bytes.
            """
            size: Int!
        ): AssistantFileUpload!
        """
        Finishes an upload started with startAssistantFileUpload, checks the file is what its name says, and returns it,
        ready to attach.
        """
        completeAssistantFileUpload(
            "The file's ID, from startAssistantFileUpload."
            id: ID!
            "The uploadId startAssistantFileUpload returned; optional, as the server keeps its own copy."
            uploadId: String
            "Every uploaded part with the ETag its PUT answered."
            parts: [AssistantFileUploadedPart!]!
        ): AssistantFile!
        """
        Abandons an upload started with startAssistantFileUpload.
        """
        abortAssistantFileUpload(
            "The file's ID, from startAssistantFileUpload."
            id: ID!
        ): Boolean!
        """
        Adds a file the assistant made (in its computer, or anywhere) to the chat as a chat file, so the person can open it
        and it can be used later by ID. Accepts the same types as attached files, up to the same size. It doesn't go in the
        store's media library; saveAssistantFileAsAsset does that.
        """
        addAssistantFile(
            "The file's content (a GraphQL multipart upload)."
            file: Upload!
            "The name to keep it under; defaults to the uploaded file's name."
            name: String
            "The chat to add it to; ignored for the assistant, which always adds to its own chat."
            conversation: String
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
