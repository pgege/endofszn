import { EmailEventListener } from '@vendure/email-plugin';
import { StoreInvitationEvent } from '../team.events';

export const storeInvitationEmailHandler = new EmailEventListener('store-invitation')
    .on(StoreInvitationEvent)
    .filter(event => event.type === 'sent')
    .setRecipient(event => event.invitation.emailAddress)
    .setFrom('{{ fromAddress }}')
    .setSubject('{{ inviterName }} invited you to {{ storeName }}')
    .setTemplateVars(event => ({
        storeName: event.email.storeName,
        inviterName: event.email.inviterName,
        link: event.email.link,
        role: event.invitation.role === 'OWNER' ? 'an owner' : 'a member of staff',
        emailAddress: event.invitation.emailAddress,
        expiresOn: event.invitation.expiresAt.toUTCString().slice(0, 16),
    }));
