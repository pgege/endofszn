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

export const uploadAssistantFileDocument = graphql(`
    mutation EndofsznUploadAssistantFile($conversation: String!, $file: Upload!) {
        uploadAssistantFile(conversation: $conversation, file: $file) {
            id
            name
            mimeType
            url
        }
    }
`);

export const designDraftChangesDocument = graphql(`
    query EndofsznAssistantDesignChanges($document: JSON!) {
        storeDesignDraftChanges(document: $document) {
            changes
            problems
        }
    }
`);

export const designDraftDocument = graphql(`
    query EndofsznAssistantDesign {
        storeDesign {
            document
        }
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
    query EndofsznApprovalSubjects($products: [String!]!, $variants: [String!]!, $orders: [String!]!, $customers: [String!]!) {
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
