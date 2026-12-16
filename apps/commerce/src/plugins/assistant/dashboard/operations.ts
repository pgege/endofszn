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
            assistantUrl
            assistantMimeType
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

export const approvalSubjectsDocument = graphql(`
    query EndofsznApprovalSubjects($products: [String!]!, $variants: [String!]!, $orders: [String!]!, $customers: [String!]!, $assets: [String!]!) {
        assets(options: { filter: { id: { in: $assets } }, take: 100 }) {
            items {
                id
                name
                preview
            }
        }
        products(options: { filter: { id: { in: $products } }, take: 100 }) {
            items {
                id
                name
                slug
                enabled
            }
        }
        productVariants(options: { filter: { id: { in: $variants } }, take: 100 }) {
            items {
                id
                name
                sku
                price
                priceWithTax
                stockOnHand
                enabled
                currencyCode
                product {
                    name
                }
            }
        }
        orders(options: { filter: { id: { in: $orders } }, take: 100 }) {
            items {
                id
                code
                state
                totalWithTax
                currencyCode
            }
        }
        customers(options: { filter: { id: { in: $customers } }, take: 100 }) {
            items {
                id
                firstName
                lastName
                emailAddress
            }
        }
    }
`);

export const runVersionsDocument = graphql(`
    query EndofsznAssistantRunVersions($runs: [String!]!) {
        studioRunVersions(runs: $runs) {
            run
            design
            designName
            version {
                number
                message
            }
        }
    }
`);

export const restoreRunVersionDocument = graphql(`
    mutation EndofsznAssistantRestoreVersion($design: String!, $version: Int!) {
        restoreStudioDesignVersion(design: $design, version: $version) {
            number
        }
    }
`);
