import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    api,
    Badge,
    Button,
    Input,
    Label,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    toast,
    useChannel,
} from '@vendure/dashboard';
import { FormEvent, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const storeTeamDocument = graphql(`
    query EndofsznStoreTeam {
        storeTeam {
            members {
                administratorId
                name
                emailAddress
                role
                isYou
            }
            invitations {
                id
                emailAddress
                role
                invitedBy
                expiresAt
                expired
                link
            }
        }
    }
`);

const inviteDocument = graphql(`
    mutation EndofsznInviteStoreMember($input: InviteStoreMemberInput!) {
        inviteStoreMember(input: $input) {
            id
        }
    }
`);

const revokeDocument = graphql(`
    mutation EndofsznRevokeStoreInvitation($id: ID!) {
        revokeStoreInvitation(id: $id) {
            id
        }
    }
`);

const updateRoleDocument = graphql(`
    mutation EndofsznUpdateStoreMemberRole($input: UpdateStoreMemberRoleInput!) {
        updateStoreMemberRole(input: $input) {
            administratorId
        }
    }
`);

const removeDocument = graphql(`
    mutation EndofsznRemoveStoreMember($administratorId: ID!) {
        removeStoreMember(administratorId: $administratorId)
    }
`);

type Team = ResultOf<typeof storeTeamDocument>['storeTeam'];
type Member = Team['members'][number];
type Role = Member['role'];

const ROLE_LABELS: Record<Role, string> = { OWNER: 'Owner', STAFF: 'Staff' };

function RoleSelect({ value, onChange, id }: { value: Role; onChange: (role: Role) => void; id?: string }) {
    return (
        <Select value={value} onValueChange={next => onChange(next as Role)}>
            <SelectTrigger id={id} className="w-32">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="OWNER">{ROLE_LABELS.OWNER}</SelectItem>
                <SelectItem value="STAFF">{ROLE_LABELS.STAFF}</SelectItem>
            </SelectContent>
        </Select>
    );
}

export function TeamSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'storeTeam', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(storeTeamDocument) });
    const [email, setEmail] = useState('');
    const [role, setRole] = useState<Role>('STAFF');
    const [busy, setBusy] = useState(false);
    const [removing, setRemoving] = useState<Member>();

    const run = async (work: () => Promise<unknown>, done: string) => {
        setBusy(true);
        try {
            await work();
            await queryClient.invalidateQueries({ queryKey });
            toast.success(done);
            return true;
        } catch (err) {
            toast.error(errorMessage(err, 'That did not work. Please try again.'));
            return false;
        } finally {
            setBusy(false);
        }
    };

    const invite = async (event: FormEvent) => {
        event.preventDefault();
        const sent = await run(
            () => api.mutate(inviteDocument, { input: { emailAddress: email.trim(), role } }),
            `Invitation sent to ${email.trim()}`,
        );
        if (sent) setEmail('');
    };

    if (error) {
        return (
            <Page pageId="endofszn-team">
                <PageTitle>Team</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="team-unavailable">
                        <p className="text-sm text-muted-foreground">
                            Only the store's owners can see and change its team. Select one of your stores to continue.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!data) {
        return null;
    }
    const { members, invitations } = data.storeTeam;

    return (
        <Page pageId="endofszn-team">
            <PageTitle>Team</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="team-members" title="Members">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Name</TableHead>
                                <TableHead>Email</TableHead>
                                <TableHead>Role</TableHead>
                                <TableHead />
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {members.map(member => (
                                <TableRow key={member.administratorId}>
                                    <TableCell>
                                        {member.name} {member.isYou && <Badge variant="outline">You</Badge>}
                                    </TableCell>
                                    <TableCell>{member.emailAddress}</TableCell>
                                    <TableCell>
                                        <RoleSelect
                                            value={member.role}
                                            onChange={next =>
                                                run(
                                                    () =>
                                                        api.mutate(updateRoleDocument, {
                                                            input: { administratorId: member.administratorId, role: next },
                                                        }),
                                                    `${member.name} is now ${ROLE_LABELS[next].toLowerCase()}`,
                                                )
                                            }
                                        />
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(member)}>
                                            Remove
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                            <TableRow>
                                <TableCell>
                                    EndofSzn Assistant <Badge variant="outline">Assistant</Badge>
                                </TableCell>
                                <TableCell colSpan={3} className="text-sm text-muted-foreground">
                                    Acts for whoever is chatting with it, with that person's permissions. It has none of its own.
                                </TableCell>
                            </TableRow>
                        </TableBody>
                    </Table>
                </PageBlock>
                <PageBlock column="main" blockId="team-invite" title="Invite someone">
                    <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
                        <div className="flex flex-col gap-2 grow max-w-sm">
                            <Label htmlFor="team-invite-email">Email address</Label>
                            <Input
                                id="team-invite-email"
                                type="email"
                                value={email}
                                required
                                onChange={event => setEmail(event.target.value)}
                            />
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="team-invite-role">Role</Label>
                            <RoleSelect id="team-invite-role" value={role} onChange={setRole} />
                        </div>
                        <Button type="submit" disabled={busy || !email.trim()}>
                            Send invitation
                        </Button>
                    </form>
                    <p className="mt-3 text-sm text-muted-foreground">
                        They join when they sign in with this email address within 7 days. Owners can change the store's details and
                        team; staff can't.
                    </p>
                </PageBlock>
                {invitations.length > 0 && (
                    <PageBlock column="main" blockId="team-invitations" title="Invitations">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Email</TableHead>
                                    <TableHead>Role</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {invitations.map(invitation => (
                                    <TableRow key={invitation.id}>
                                        <TableCell>{invitation.emailAddress}</TableCell>
                                        <TableCell>{ROLE_LABELS[invitation.role]}</TableCell>
                                        <TableCell className="text-sm text-muted-foreground">
                                            {invitation.expired
                                                ? 'Expired'
                                                : `Sent by ${invitation.invitedBy}, expires ${new Date(invitation.expiresAt).toLocaleDateString()}`}
                                        </TableCell>
                                        <TableCell className="text-right whitespace-nowrap">
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() =>
                                                    navigator.clipboard
                                                        .writeText(invitation.link)
                                                        .then(() => toast.success('Link copied'))
                                                }
                                            >
                                                Copy link
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() =>
                                                    run(
                                                        () =>
                                                            api.mutate(inviteDocument, {
                                                                input: { emailAddress: invitation.emailAddress, role: invitation.role },
                                                            }),
                                                        `Invitation sent again to ${invitation.emailAddress}`,
                                                    )
                                                }
                                            >
                                                Resend
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() =>
                                                    run(
                                                        () => api.mutate(revokeDocument, { id: invitation.id }),
                                                        `Invitation for ${invitation.emailAddress} revoked`,
                                                    )
                                                }
                                            >
                                                Revoke
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </PageBlock>
                )}
            </PageLayout>
            <AlertDialog open={!!removing} onOpenChange={open => !open && setRemoving(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            They lose access to this store from their next request. They keep their account and any other stores.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                const member = removing;
                                setRemoving(undefined);
                                if (member) {
                                    void run(
                                        () => api.mutate(removeDocument, { administratorId: member.administratorId }),
                                        `${member.name} was removed`,
                                    );
                                }
                            }}
                        >
                            Remove
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Page>
    );
}
