import { graphql } from '@/gql';

export const assistantApprovalsDocument = graphql(`
    query EndofsznAssistantApprovals($conversation: String!) {
        assistantApprovals(conversation: $conversation) {
            id
            label
            expiresAt
        }
    }
`);

export const revokeAssistantApprovalDocument = graphql(`
    mutation EndofsznRevokeAssistantApproval($id: ID!) {
        revokeAssistantApproval(id: $id)
    }
`);

export const stopAssistantTasksDocument = graphql(`
    mutation EndofsznStopAssistantTasks($conversation: String!) {
        stopAssistantTasks(conversation: $conversation)
    }
`);

export const startAssistantFileUploadDocument = graphql(`
    mutation EndofsznStartAssistantFileUpload($conversation: String!, $name: String!, $size: Int!) {
        startAssistantFileUpload(conversation: $conversation, name: $name, size: $size) {
            file {
                id
            }
            uploadId
            partSize
            parts {
                number
                url
            }
        }
    }
`);

export const completeAssistantFileUploadDocument = graphql(`
    mutation EndofsznCompleteAssistantFileUpload($id: ID!, $uploadId: String, $parts: [AssistantFileUploadedPart!]!) {
        completeAssistantFileUpload(id: $id, uploadId: $uploadId, parts: $parts) {
            id
            name
            mimeType
            url
        }
    }
`);

export const abortAssistantFileUploadDocument = graphql(`
    mutation EndofsznAbortAssistantFileUpload($id: ID!) {
        abortAssistantFileUpload(id: $id)
    }
`);

export const pageEntityDocument = graphql(`
    query EndofsznAssistantPage($id: ID!, $product: Boolean!, $variant: Boolean!, $order: Boolean!, $customer: Boolean!) {
        product(id: $id) @include(if: $product) {
            id
            name
        }
        productVariant(id: $id) @include(if: $variant) {
            id
            name
            sku
        }
        order(id: $id) @include(if: $order) {
            id
            code
        }
        customer(id: $id) @include(if: $customer) {
            id
            firstName
            lastName
        }
    }
`);

