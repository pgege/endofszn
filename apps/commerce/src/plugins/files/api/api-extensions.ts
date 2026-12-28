import gql from 'graphql-tag';

export const filesAdminApiExtensions = gql`
    "What a command in the chat's files sandbox printed, and the files it wrote."
    type FilesCommandResult {
        "The command's exit code: 0 when it worked; 124 when it was stopped after 45 seconds."
        exitCode: Int!
        "What it printed (stdout, then [stderr]), cut to its start and end past 20,000 characters."
        output: String!
        "Files it wrote to output/ (up to 100 and 1 GB a command; the rest wait for the next): now chat files, and in files/ for the next command."
        files: [AssistantFile!]!
    }

    extend type Mutation {
        """
        Runs a bash command in the chat's files sandbox: a machine with Python 3.12 and document tools (pandas, polars,
        openpyxl, xlrd, pypdf, pdfplumber, pypdfium2, pdf2image, python-docx, docx2txt, markitdown, Pillow, matplotlib,
        curl), no internet and no access to the store. The chat's files are in files/ (their names, made safe for a shell);
        work/ keeps anything between commands; anything written to output/ comes back as chat files (pictures are shown
        to the assistant) and moves to files/. Each command has 45 seconds. It reads and makes files only: change the
        store with the GraphQL tools. conversation names the chat when a person, not the assistant, runs it.
        """
        runFilesCommand(
            "The bash command to run in the sandbox."
            command: String!
            "The chat whose sandbox to use; required for people, ignored for the assistant, which always uses its own chat."
            conversation: String
        ): FilesCommandResult!
    }
`;
