import { graphql, ResultOf } from '@/gql';

export const notificationsDocument = graphql(`
    query EndofsznNotifications($options: NotificationListOptions) {
        notifications(options: $options) {
            items {
                id
                eventType
                title
                body
                link
                createdAt
                readAt
            }
            totalItems
        }
        unreadNotificationCount
    }
`);

export const unreadCountDocument = graphql(`
    query EndofsznUnreadNotificationCount {
        unreadNotificationCount
    }
`);

export const markReadDocument = graphql(`
    mutation EndofsznMarkNotificationsRead($ids: [String!], $all: Boolean) {
        markNotificationsRead(ids: $ids, all: $all)
    }
`);

export const archiveDocument = graphql(`
    mutation EndofsznArchiveNotifications($ids: [String!]!) {
        archiveNotifications(ids: $ids)
    }
`);

export const notificationSettingsDocument = graphql(`
    query EndofsznNotificationSettings {
        notificationEventTypes {
            type
            label
            description
        }
        notificationSettings {
            preferences {
                eventType
                inApp
                email
                frequency
            }
            quietHours {
                start
                end
                timeZone
            }
        }
        alertRules {
            id
            name
            eventType
            recipients {
                roles
                people
                addresses
            }
            channels
            frequency
            enabled
            builtIn
        }
    }
`);

export const setPreferenceDocument = graphql(`
    mutation EndofsznSetNotificationPreference($input: NotificationPreferenceInput!) {
        setNotificationPreference(input: $input) {
            eventType
        }
    }
`);

export const setQuietHoursDocument = graphql(`
    mutation EndofsznSetQuietHours($input: QuietHoursInput) {
        setQuietHours(input: $input) {
            quietHours {
                start
            }
        }
    }
`);

export const createAlertDocument = graphql(`
    mutation EndofsznCreateAlertRule($input: AlertRuleInput!) {
        createAlertRule(input: $input) {
            id
        }
    }
`);

export const updateAlertDocument = graphql(`
    mutation EndofsznUpdateAlertRule($id: String!, $input: AlertRuleInput!) {
        updateAlertRule(id: $id, input: $input) {
            id
        }
    }
`);

export const deleteAlertDocument = graphql(`
    mutation EndofsznDeleteAlertRule($id: String!) {
        deleteAlertRule(id: $id)
    }
`);

export const emailSendingDocument = graphql(`
    query EndofsznEmailSending($options: EmailDeliveryListOptions) {
        emailSending {
            sender {
                fromName
                fromAddress
                replyTo
            }
            domains {
                id
                name
                kind
                status
                verifiedAt
                lastCheckedAt
            }
            limits {
                dailyCampaignCap
                warmupStage
                campaignsPaused
                pausedReason
            }
        }
        emailDeliveries(options: $options) {
            items {
                id
                recipient
                subject
                eventType
                status
                sentAt
                openedAt
                clickedAt
                error
                createdAt
            }
            totalItems
        }
    }
`);

export const updateSenderDocument = graphql(`
    mutation EndofsznUpdateEmailSender($input: EmailSenderInput!) {
        updateEmailSender(input: $input) {
            fromName
            fromAddress
            replyTo
        }
    }
`);

export const platformSettingsDocument = graphql(`
    query EndofsznPlatformMessagingSettings {
        platformMessagingSettings {
            businessAddress
        }
    }
`);

export const updatePlatformSettingsDocument = graphql(`
    mutation EndofsznUpdatePlatformMessagingSettings($input: PlatformMessagingSettingsInput!) {
        updatePlatformMessagingSettings(input: $input) {
            businessAddress
        }
    }
`);

export type NotificationItem = ResultOf<typeof notificationsDocument>['notifications']['items'][number];
export type AlertRuleItem = ResultOf<typeof notificationSettingsDocument>['alertRules'][number];
export type EventTypeItem = ResultOf<typeof notificationSettingsDocument>['notificationEventTypes'][number];
export type PreferenceItem = ResultOf<typeof notificationSettingsDocument>['notificationSettings']['preferences'][number];

/** Query keys every messaging page uses, so live updates and saves refresh the right ones. */
export const keys = {
    notifications: (store: string | undefined) => ['endofszn', 'notifications', store] as const,
    unread: (store: string | undefined) => ['endofszn', 'notifications', 'unread', store] as const,
    settings: (store: string | undefined) => ['endofszn', 'notification-settings', store] as const,
    sending: (store: string | undefined) => ['endofszn', 'email-sending', store] as const,
};
