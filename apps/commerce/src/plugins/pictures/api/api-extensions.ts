import gql from 'graphql-tag';

export const pictureAdminApiExtensions = gql`
    """
    A copy of a picture small enough to look at (at most 1024 px across), as a data URL. The GraphQL tools show it to the
    assistant as a picture.
    """
    type PictureCopy {
        """
        The copy as a data URL.
        """
        url: String!
        """
        The copy's width in pixels.
        """
        width: Int!
        """
        The copy's height in pixels.
        """
        height: Int!
        """
        The copy's type, such as image/jpeg.
        """
        mimeType: String!
        """
        Where the full picture is: the chat file's address for a picture in a chat, or the asset's preview for a picture in
        the store.
        """
        file: String!
    }

    """
    A picture made or edited in an assistant chat. It stays with the chat, like an attached file, until it's added to the
    store with saveAssistantFileAsAsset.
    """
    type ChatPicture {
        """
        The chat file with the full picture. Use its id with saveAssistantFileAsAsset, or as the source of another edit.
        """
        file: AssistantFile!
        """
        The full picture's width in pixels.
        """
        width: Int!
        """
        The full picture's height in pixels.
        """
        height: Int!
        """
        A small copy to look at.
        """
        copy: PictureCopy!
    }

    """
    What making and editing pictures can do right now, with the picture providers this platform has set up.
    """
    type PictureAbilities {
        """
        Whether generatePicture works.
        """
        generate: Boolean!
        """
        The edits editPicture can make.
        """
        edits: [PictureEdit!]!
    }

    """
    An edit editPicture can make.
    """
    enum PictureEdit {
        """
        Cut the subject out onto a transparent background.
        """
        REMOVE_BACKGROUND
        """
        Keep the subject exactly as it is and give it a new setting, described in prompt (such as on a light oak table in
        morning light).
        """
        NEW_BACKGROUND
        """
        Extend the picture to a new shape (aspectRatio), filling the new space to match; prompt can describe what fills it.
        """
        EXTEND
        """
        Make a picture of up to 1 megapixel four times larger and sharper.
        """
        UPSCALE
        """
        Replace what find describes with what prompt describes.
        """
        REPLACE
        """
        Recolour what find describes, as prompt says (such as forest green).
        """
        RECOLOR
    }

    """
    The picture to edit: one in the store's Assets, or a file in this chat (attached, or made by generatePicture or an
    earlier edit). Give exactly one.
    """
    input PictureSourceInput {
        """
        A picture in the store's Assets.
        """
        assetId: ID
        """
        A file in this chat.
        """
        fileId: ID
    }

    extend type Asset {
        """
        A small copy of this picture to look at. Null for assets that aren't pictures, and after the first 4 in one request.
        """
        picture: PictureCopy
    }

    extend type Query {
        """
        What making and editing pictures can do right now.
        """
        pictureAbilities: PictureAbilities!
    }

    extend type Mutation {
        """
        Makes 1 to 3 pictures from a description: product pictures, storefront photos, backgrounds, textures or
        illustrations. They're kept in the chat, and nothing is added to the store. Pictures made and edited count toward a
        daily limit per store.
        """
        generatePicture(
            """
            What the picture shows, in English: the subject, setting, light, style and colours.
            """
            prompt: String!
            """
            The shape: 1:1, 3:2, 2:3, 4:5, 5:4, 16:9, 9:16, 21:9 or 9:21.
            """
            aspectRatio: String = "1:1"
            """
            How many to make, 1 to 3.
            """
            count: Int = 1
            """
            The chat to keep them in. An assistant's call uses its own chat; a person names theirs.
            """
            conversation: String
        ): [ChatPicture!]!
        """
        Edits a picture from the store's Assets or this chat and keeps the result in the chat. The original is unchanged,
        and nothing is added to the store. Counts toward the daily limit per store.
        """
        editPicture(
            """
            The picture to edit.
            """
            source: PictureSourceInput!
            """
            The edit to make.
            """
            edit: PictureEdit!
            """
            NEW_BACKGROUND, REPLACE and RECOLOR: what the result should show. EXTEND: what fills the new space (optional).
            """
            prompt: String
            """
            REPLACE and RECOLOR: what in the picture to change, such as the coffee cup or the tee.
            """
            find: String
            """
            EXTEND: the new shape, one of those generatePicture takes.
            """
            aspectRatio: String
            """
            The chat to keep the result in. An assistant's call uses its own chat; a person names theirs.
            """
            conversation: String
        ): ChatPicture!
    }
`;
