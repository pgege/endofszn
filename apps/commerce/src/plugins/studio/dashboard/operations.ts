import { graphql, ResultOf } from '@/gql';

export const designsDocument = graphql(`
    query EndofsznStudioDesigns($archived: Boolean) {
        studioDesigns(archived: $archived) {
            id
            name
            status
            headVersion
            draftTree
            kitVersion
            templateVersion
            updatedAt
            flags {
                kind
                message
            }
        }
    }
`);

export const versionsDocument = graphql(`
    query EndofsznStudioVersions($design: String!, $take: Int) {
        studioDesignVersions(design: $design, take: $take) {
            number
            message
            tree
            createdAt
            author {
                kind
                name
                actingFor
            }
            checks {
                status
                summary
            }
        }
    }
`);

export const previewDocument = graphql(`
    query EndofsznStudioPreview($design: String!, $version: Int) {
        studioDesignPreview(design: $design, version: $version) {
            url
            expiresAt
            tree
        }
    }
`);

export const contentDocument = graphql(`
    query EndofsznStudioContent($design: String!) {
        studioDesignContent(design: $design, take: 5) {
            draft
            draftRevision
            published
            publishedRevision
            publishedAt
        }
    }
`);

export const checkDocument = graphql(`
    query EndofsznStudioCheck($design: String!, $version: Int) {
        studioDesignCheck(design: $design, version: $version)
    }
`);

export const filesDocument = graphql(`
    query EndofsznStudioFiles($design: String!) {
        storeDesignFiles(design: $design) {
            tree
            files {
                path
                hash
            }
            protected
        }
    }
`);

export const fileDocument = graphql(`
    query EndofsznStudioFile($design: String!, $path: String!, $version: Int) {
        storeDesignFile(design: $design, path: $path, version: $version) {
            path
            hash
            text
            base64
        }
    }
`);

export const archiveDocument = graphql(`
    query EndofsznStudioArchive($design: String!) {
        storeDesignCodeArchive(design: $design) {
            filename
            base64
        }
    }
`);

export const createDocument = graphql(`
    mutation EndofsznStudioCreate($name: String!) {
        createStudioDesign(name: $name) {
            id
        }
    }
`);

export const duplicateDocument = graphql(`
    mutation EndofsznStudioDuplicate($id: String!, $name: String) {
        duplicateStudioDesign(id: $id, name: $name) {
            id
        }
    }
`);

export const renameDocument = graphql(`
    mutation EndofsznStudioRename($id: String!, $name: String!) {
        renameStudioDesign(id: $id, name: $name) {
            id
            name
        }
    }
`);

export const archiveDesignDocument = graphql(`
    mutation EndofsznStudioArchiveDesign($id: String!) {
        archiveStudioDesign(id: $id) {
            id
        }
    }
`);

export const restoreDocument = graphql(`
    mutation EndofsznStudioRestore($design: String!, $version: Int!) {
        restoreStudioDesignVersion(design: $design, version: $version) {
            number
        }
    }
`);

export const saveFilesDocument = graphql(`
    mutation EndofsznStudioSaveFiles($design: String!, $files: [StoreDesignFileInput!]!, $message: String) {
        saveStoreDesignFiles(design: $design, files: $files, message: $message) {
            version {
                number
            }
            conflicts
            changed
            deleted
            refused {
                path
                reason
            }
            diagnostics {
                kind
                file
                line
                column
                rule
                message
            }
            preview {
                status
                errors
            }
            draftTree
        }
    }
`);

export const formatDocument = graphql(`
    mutation EndofsznStudioFormat($design: String!, $path: String!, $text: String!) {
        formatStoreDesignFile(design: $design, path: $path, text: $text)
    }
`);

export const warmDocument = graphql(`
    mutation EndofsznStudioWarm($design: String!, $for: StudioWarmUp!) {
        warmStudioDesign(design: $design, for: $for)
    }
`);

export const runCheckDocument = graphql(`
    mutation EndofsznStudioRunCheck($design: String!, $version: Int) {
        runStudioDesignCheck(design: $design, version: $version)
    }
`);

export const updateContentDocument = graphql(`
    mutation EndofsznStudioUpdateContent($design: String!, $values: JSON!, $base: Int) {
        updateStudioDesignContent(design: $design, values: $values, baseRevision: $base) {
            draft
            draftRevision
            publishedRevision
        }
    }
`);

export const publishContentDocument = graphql(`
    mutation EndofsznStudioPublishContent($design: String!) {
        publishStudioDesignContent(design: $design) {
            draftRevision
            publishedRevision
            publishedAt
        }
    }
`);

export type StudioDesign = ResultOf<typeof designsDocument>['studioDesigns'][number];
export type StudioVersion = ResultOf<typeof versionsDocument>['studioDesignVersions'][number];
export type SaveResult = ResultOf<typeof saveFilesDocument>['saveStoreDesignFiles'];


export const deploymentsDocument = graphql(`
    query EndofsznStudioDeployments($design: String, $take: Int) {
        studioDeployments(design: $design, take: $take) {
            id
            design
            designName
            version
            status
            summary
            pages
            live
            createdAt
            finishedAt
            renderedAt
            checks {
                status
                summary
            }
            problems {
                path
                problem
            }
            warnings {
                path
                problem
            }
            author {
                kind
                name
                actingFor
            }
        }
    }
`);

export const routingDocument = graphql(`
    query EndofsznStudioRouting {
        studioRouting {
            revision
            canRollBack
            url
            updatedAt
            live {
                id
                design
                designName
                version
            }
            previous {
                id
                design
                designName
                version
            }
        }
    }
`);

export const deployDocument = graphql(`
    mutation EndofsznStudioDeploy($design: String!, $version: Int) {
        deployStudioDesign(design: $design, version: $version) {
            id
            status
            version
        }
    }
`);

export const setLiveDocument = graphql(`
    mutation EndofsznStudioSetLive($deployment: String!) {
        setLiveStudioDeployment(deployment: $deployment) {
            revision
            live {
                id
                version
                designName
            }
        }
    }
`);

export const rollBackDocument = graphql(`
    mutation EndofsznStudioRollBack {
        rollBackStudioDeployment {
            revision
            live {
                id
                version
                designName
            }
        }
    }
`);

export type StudioDeploymentView = ResultOf<typeof deploymentsDocument>['studioDeployments'][number];
