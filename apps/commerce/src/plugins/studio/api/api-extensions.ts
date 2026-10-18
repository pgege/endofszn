import gql from 'graphql-tag';

export const studioAdminApiExtensions = gql`
    """
    A storefront design in the Storefront studio: a React site the builder and the store's owners edit, kept as
    numbered versions. Staff can see designs, versions, previews, checks and content, but never the code.
    """
    type StudioDesign {
        id: String!
        name: String!
        "active, archived, or scratch (a variation the builder is trying on its own copy)."
        status: String!
        "For a variation, the design it was copied from."
        parentId: String
        "A hash of every file in the draft; it changes with every edit."
        draftTree: String!
        "The latest version's number, or null before the first version."
        headVersion: Int
        "The storefront template the design started from."
        templateVersion: String!
        "The @endofszn/storefront-kit version the design uses."
        kitVersion: String!
        "Problems the platform found, such as a kit update that failed its checks."
        flags: [StudioDesignFlag!]!
        createdAt: DateTime!
        updatedAt: DateTime!
    }

    "A problem the platform found with a design."
    type StudioDesignFlag {
        "kit-upgrade-failed or checks-failed."
        kind: String!
        message: String!
        "Lines from the failing output."
        details: [String!]!
        at: DateTime!
    }

    "Who made a version: a person, the builder or the assistant on someone's behalf, or the platform."
    type StudioAuthor {
        "person, builder or platform."
        kind: String!
        name: String!
        "For the builder or the assistant, the person it worked for."
        actingFor: String
        "The chat the change came from."
        chatId: String
    }

    "The background checks of a version: a clean build, smoke tests on phones, accessibility, the kit's required parts and saved flows."
    type StudioVersionChecks {
        "pending, passed or failed."
        status: String!
        summary: String
    }

    "A saved state of a design's code. Versions never change; restoring one makes a new version."
    type StudioDesignVersion {
        number: Int!
        "The version it was made from."
        parent: Int
        "A hash of every file in the version."
        tree: String!
        "What changed, in words."
        message: String!
        author: StudioAuthor!
        checks: StudioVersionChecks
        createdAt: DateTime!
    }

    "A link to the design's preview, for the studio page's frame or a teammate."
    type StudioDesignPreview {
        url: String!
        expiresAt: DateTime!
        "The version's tree when the preview is pinned to a version; null for the live draft."
        tree: String
    }

    "A file in a design."
    type StoreDesignFileEntry {
        path: String!
        "The sha256 of the contents; send it back as baseHash when saving the file."
        hash: String!
    }

    "The files of a design's draft or of one of its versions."
    type StoreDesignFiles {
        tree: String!
        files: [StoreDesignFileEntry!]!
        "Files the studio keeps as they are; saving them is refused."
        protected: [String!]!
    }

    "One file's contents: text for text files, base64 for anything else."
    type StoreDesignFile {
        path: String!
        hash: String!
        text: String
        base64: String
    }

    "A file to save from the Code tab."
    input StoreDesignFileInput {
        "The path inside the design, such as app/blocks/Hero.tsx."
        path: String!
        "The new text, or null to delete the file."
        contents: String
        "The hash of the file as it was when editing started, or null for a new file. A file changed since is not saved."
        baseHash: String
    }

    "A problem found after a change: a compile error, a type error, or a lint error in a changed file."
    type StudioDiagnostic {
        "compile, types or lint."
        kind: String!
        file: String!
        line: Int
        column: Int
        rule: String
        message: String!
    }

    "A file the studio didn't take, and why."
    type StudioRefusedFile {
        path: String!
        reason: String!
    }

    "What the preview did with a change."
    type StudioPreviewResult {
        "rendered, errors, compile-errors, no-preview (nobody had it open) or timeout."
        status: String!
        ms: Float
        errors: [String!]!
    }

    "The outcome of saving files in the Code tab."
    type StoreDesignSaveResult {
        "The version the save made, or null when nothing changed."
        version: StudioDesignVersion
        "Files someone else changed since baseHash; they weren't saved, so merge them and save again."
        conflicts: [String!]!
        changed: [String!]!
        deleted: [String!]!
        refused: [StudioRefusedFile!]!
        diagnostics: [StudioDiagnostic!]!
        preview: StudioPreviewResult
        "The draft's new tree, or null when nothing changed."
        draftTree: String
    }

    "A design's code as a zip file."
    type StoreDesignCodeArchive {
        filename: String!
        base64: String!
    }

    "A saved state of a design's content."
    type StudioDesignContentRevision {
        number: Int!
        values: JSON!
        message: String
        "The person who saved it, when known."
        author: String
        "dashboard, assistant or system."
        source: String!
        createdAt: DateTime!
    }

    """
    The words, pictures and links a design shows, as app/content.ts declares them (groups of fields). The draft
    shows in previews; shoppers see the published copy. Fields the design doesn't declare are kept but unused.
    """
    type StudioDesignContent {
        design: String!
        draft: JSON!
        "Pass it as baseRevision when saving, so a change made meanwhile isn't overwritten."
        draftRevision: Int!
        published: JSON
        publishedRevision: Int
        publishedAt: DateTime
        "The latest revisions, newest first."
        revisions: [StudioDesignContentRevision!]!
    }

    "A brand to start a design with: colours as six-digit hex, fonts from the kit's list and a corner radius."
    input StudioBrandInput {
        primary: String
        accent: String
        background: String
        foreground: String
        "Inter, System UI, Georgia, Rounded or Monospace."
        headingFont: String
        bodyFont: String
        "Such as 8px."
        radius: String
    }

    "What a person is about to do, so the studio can start the design's workspace before they need it."
    enum StudioWarmUp {
        chat
        code
    }

    extend type Query {
        "The store's studio designs, newest first: active ones, or archived ones with archived: true."
        studioDesigns(archived: Boolean): [StudioDesign!]!
        "One of the store's studio designs, or null if the store has no such design."
        studioDesign(id: String!): StudioDesign
        "A design's versions, newest first. Pass before (a version number) to page back."
        studioDesignVersions(design: String!, before: Int, take: Int): [StudioDesignVersion!]!
        "A preview link to the design's draft, or to a version when one is given, opening at path (default /)."
        studioDesignPreview(design: String!, version: Int, path: String): StudioDesignPreview!
        "The latest stored checks of the draft or a version, or null if they haven't run."
        studioDesignCheck(design: String!, version: Int): JSON
        "The design's content: the draft, the published copy and the latest revisions (take, default 10)."
        studioDesignContent(design: String!, take: Int): StudioDesignContent!
        "Owners only: the files of the draft, or of a version."
        storeDesignFiles(design: String!, version: Int): StoreDesignFiles!
        "Owners only: one file of the draft or of a version, or null if there's no such file."
        storeDesignFile(design: String!, path: String!, version: Int): StoreDesignFile
        "Owners only: the design's code as a zip, to keep or to work on elsewhere."
        storeDesignCodeArchive(design: String!): StoreDesignCodeArchive!
    }

    extend type Mutation {
        "Starts a design from the latest storefront template, with the store's brand when given."
        createStudioDesign(name: String!, brand: StudioBrandInput): StudioDesign!
        "Copies a design, with its draft, as a new design."
        duplicateStudioDesign(id: String!, name: String): StudioDesign!
        renameStudioDesign(id: String!, name: String!): StudioDesign!
        "Hides a design from the list; it can be brought back."
        archiveStudioDesign(id: String!): StudioDesign!
        unarchiveStudioDesign(id: String!): StudioDesign!
        "Makes an older version the draft again, saved as a new version."
        restoreStudioDesignVersion(design: String!, version: Int!): StudioDesignVersion!
        """
        Owners only: saves files from the Code tab as one version. Each file carries the hash it was edited from;
        a file someone changed since isn't saved and comes back in conflicts. Type and lint errors come back too.
        """
        saveStoreDesignFiles(design: String!, files: [StoreDesignFileInput!]!, message: String): StoreDesignSaveResult!
        "Owners only: formats a file's text with the design's Prettier, without saving it."
        formatStoreDesignFile(design: String!, path: String!, text: String!): String!
        "Starts the design's workspace ahead of a chat or a Code tab edit, so the first change is quick."
        warmStudioDesign(design: String!, for: StudioWarmUp!): Boolean!
        "Runs the version checks now, on the draft or a version, and returns the results."
        runStudioDesignCheck(design: String!, version: Int): JSON!
        """
        Saves the design's draft content: the whole object of groups, as app/content.ts declares them. Previews
        update at once; shoppers see it after publishStudioDesignContent.
        """
        updateStudioDesignContent(design: String!, values: JSON!, baseRevision: Int, message: String): StudioDesignContent!
        "Publishes the draft content, so the live site shows it."
        publishStudioDesignContent(design: String!): StudioDesignContent!
    }
`;

export const studioShopApiExtensions = gql`
    extend type Query {
        """
        The words, pictures and links a studio design shows: the published copy, or the draft for the design's own
        preview. Null when nothing has been saved, so the design shows its starting content.
        """
        storefrontContent(design: String): JSON
    }
`;
