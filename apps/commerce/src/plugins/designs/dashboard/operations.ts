import { graphql, ResultOf } from '@/gql';

/**
 * The storefront designs' GraphQL: kaboo-workspace's artifacts fields as the Admin API mounts them (IDs as String).
 * No aliases: the mount forwards each field by name, so two aliased copies of one field would read back the same.
 */

export const designsDocument = graphql(`
    query EndofsznDesigns {
        artifacts {
            id
            name
            parentId
            versions {
                number
                title
                author
                createdAt
            }
            changeRequests(status: "open") {
                number
                title
                openedBy
                updatedAt
                checks {
                    name
                    status
                    blocks
                    overridable
                }
            }
        }
        liveVersion {
            artifact {
                id
                name
            }
            version
            setBy
            setAt
            overrides
        }
    }
`);

export const designDocument = graphql(`
    query EndofsznDesign($id: String!) {
        artifact(id: $id) {
            id
            name
            parentId
            versions {
                number
                commit
                title
                changeRequest
                author
                createdAt
                checks(tier: "live") {
                    name
                    status
                    message
                    blocks
                    overridable
                }
            }
            changeRequests {
                number
                title
                branch
                status
                openedBy
                mergedVersion
                createdAt
                updatedAt
                head
                checks {
                    name
                    status
                    message
                    blocks
                    overridable
                }
            }
        }
        liveVersion {
            artifact {
                id
                name
            }
            version
            setBy
            setAt
            overrides
        }
    }
`);

export const filesDocument = graphql(`
    query EndofsznDesignFiles($id: String!, $revision: String) {
        artifact(id: $id) {
            id
            files(revision: $revision) {
                path
                size
            }
        }
    }
`);

export const fileDocument = graphql(`
    query EndofsznDesignFile($id: String!, $revision: String, $path: String!) {
        artifact(id: $id) {
            id
            file(revision: $revision, path: $path)
        }
    }
`);

export const diffDocument = graphql(`
    query EndofsznDesignDiff($id: String!, $from: String!, $to: String!) {
        artifact(id: $id) {
            id
            diff(from: $from, to: $to) {
                path
                status
            }
        }
    }
`);

export const createDocument = graphql(`
    mutation EndofsznCreateDesign($name: String!) {
        createArtifact(name: $name) {
            id
        }
    }
`);

export const duplicateDocument = graphql(`
    mutation EndofsznDuplicateDesign($artifactId: String!, $name: String!) {
        duplicateArtifact(artifactId: $artifactId, name: $name) {
            id
        }
    }
`);

export const renameDocument = graphql(`
    mutation EndofsznRenameDesign($artifactId: String!, $name: String!) {
        renameArtifact(artifactId: $artifactId, name: $name) {
            id
            name
        }
    }
`);

export const saveFilesDocument = graphql(`
    mutation EndofsznSaveDesignFiles($artifactId: String!, $changeRequest: Int, $message: String!, $files: [ArtifactFileInput!]!) {
        saveArtifactFiles(artifactId: $artifactId, changeRequest: $changeRequest, message: $message, files: $files) {
            number
            title
            head
        }
    }
`);


export const closeDocument = graphql(`
    mutation EndofsznCloseChangeRequest($artifactId: String!, $number: Int!) {
        closeChangeRequest(artifactId: $artifactId, number: $number) {
            number
            status
        }
    }
`);

export const reopenDocument = graphql(`
    mutation EndofsznReopenChangeRequest($artifactId: String!, $number: Int!) {
        reopenChangeRequest(artifactId: $artifactId, number: $number) {
            number
            status
        }
    }
`);

/**
 * Merges, publishes and the checks before going live run in the background (they can take longer than a request may
 * wait): starting one answers at once with its id, and the store's live stream says when it finished.
 */
export const startMergeDocument = graphql(`
    mutation EndofsznStartDesignMerge($design: String!, $changeRequest: Int!) {
        startDesignMerge(design: $design, changeRequest: $changeRequest) {
            id
            status
        }
    }
`);

export const startPublishDocument = graphql(`
    mutation EndofsznStartDesignPublish($design: String!, $version: Int!, $override: Boolean) {
        startDesignPublish(design: $design, version: $version, override: $override) {
            id
            status
        }
    }
`);

export const startChecksDocument = graphql(`
    mutation EndofsznStartDesignChecks($design: String!, $version: Int!, $again: Boolean) {
        startDesignChecks(design: $design, version: $version, again: $again) {
            id
            status
        }
    }
`);

export const startDraftChecksDocument = graphql(`
    mutation EndofsznStartDraftChecks($design: String!, $changeRequest: Int!) {
        startDraftChecks(design: $design, changeRequest: $changeRequest) {
            id
            status
        }
    }
`);

export const designActionDocument = graphql(`
    query EndofsznDesignAction($id: String!) {
        designAction(id: $id) {
            id
            kind
            status
            result
            problem
        }
    }
`);

/**
 * Each open change request's start version, whether it has work yet and whether its latest push is being checked
 * (asked again on every design.updated, which the start and end of a check send).
 */
export const draftInfoDocument = graphql(`
    query EndofsznDesignDraftInfo($artifactId: String!) {
        designChangeRequests(artifactId: $artifactId, status: "open") {
            number
            startedFrom
            changed
            checking
        }
    }
`);

export const openDraftDocument = graphql(`
    mutation EndofsznOpenDesignDraft($artifactId: String!, $title: String!, $fromVersion: Int) {
        openDesignDraft(artifactId: $artifactId, title: $title, fromVersion: $fromVersion) {
            number
            startedFrom
        }
    }
`);

/** Under designsKey, so every design.updated (including an action finishing) asks again. */
export const designActionKey = (id: string) => [...designsKey, 'action', id] as const;

export type DesignSummary = ResultOf<typeof designsDocument>['artifacts'][number];
export type Design = NonNullable<ResultOf<typeof designDocument>['artifact']>;
export type DesignVersion = Design['versions'][number];
export type ChangeRequest = Design['changeRequests'][number];
export type LiveVersion = NonNullable<ResultOf<typeof designDocument>['liveVersion']>;
export type Check = ChangeRequest['checks'][number];
/** A background merge's result (the design field mergeChangeRequest, as design-actions.ts asks for it). */
export interface MergeResult {
    merged: boolean;
    version: { number: number } | null;
    reason: string | null;
    conflicts: string[];
    checks: Check[];
}
/** A background publish's result (setLiveVersion). */
export interface PublishResult {
    version: number;
    overrides: string[];
}

/** A revision's preview (the workspace builds it when nothing has); asked again when a design.updated event arrives. */
export const designPreviewDocument = graphql(`
    query EndofsznDesignPreview($design: String!, $revision: String!) {
        designPreview(design: $design, revision: $revision) {
            status
            url
            thumbnail
            problem
        }
    }
`);

/** A revision's small picture for the version picker: never starts a build (pointing at a row shouldn't build it). */
export const designPictureDocument = graphql(`
    query EndofsznDesignPicture($design: String!, $revision: String!) {
        designPreview(design: $design, revision: $revision, build: false) {
            status
            thumbnail
        }
    }
`);
export const designPictureKey = (id: string, revision: string) => [...designsKey, 'picture', id, revision] as const;

export const buildDesignPreviewAgainDocument = graphql(`
    mutation EndofsznBuildDesignPreviewAgain($design: String!, $revision: String!) {
        buildDesignPreviewAgain(design: $design, revision: $revision) {
            status
            url
            problem
        }
    }
`);

export type DesignPreview = ResultOf<typeof designPreviewDocument>['designPreview'];

/** Query keys: everything under `designsKey` refreshes on a `design.updated` live event. */
export const designsKey = ['endofszn', 'designs'] as const;
export const designKey = (id: string) => [...designsKey, 'design', id] as const;
export const designPreviewKey = (id: string, revision: string) => [...designsKey, 'preview', id, revision] as const;
