#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const mailbox = join(dirname(fileURLToPath(import.meta.url)), '../static/email/test-emails');
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(query, { token, bearer, variables } = {}) {
    const res = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const emailFor = label => `${label}-${stamp}@example.com`;

async function person(label) {
    const signIn = await signInWithTestIssuer({ api: 'admin-api', email: emailFor(label), givenName: label[0].toUpperCase() + label.slice(1) });
    return { label, email: emailFor(label), bearer: signIn.token, result: signIn.result };
}

const at = (who, store) => (query, variables) => gql(query, { token: store.token, bearer: who.bearer, variables });
const storePermissions = async (who, store) =>
    (await gql('{ me { channels { code permissions } } }', { bearer: who.bearer })).data?.me?.channels?.find(c => c.code === store.code)?.permissions ?? [];

const TEAM = '{ storeTeam { members { administratorId name emailAddress role isYou } invitations { id emailAddress role expired link } } }';
const invite = (as, emailAddress, role) =>
    as('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id emailAddress role expiresAt link } }', {
        input: { emailAddress, role },
    });
const setRole = (as, administratorId, role) =>
    as('mutation($input: UpdateStoreMemberRoleInput!) { updateStoreMemberRole(input: $input) { role } }', { input: { administratorId, role } });
const remove = (as, administratorId) => as('mutation($id: ID!) { removeStoreMember(administratorId: $id) }', { id: administratorId });

const olga = await person('olga');
const store = (
    await gql('mutation { createStore(input: { name: "Olga Outfitters", locale: "en-US" }) { id code token } }', { bearer: olga.bearer })
).data?.createStore;
const asOlga = at(olga, store);
const team = async () => (await asOlga(TEAM)).data?.storeTeam;
const first = await team();
check('a new store has its creator as the only owner', first?.members?.length === 1 && first.members[0].role === 'OWNER' && first.members[0].isYou);

const invited = await invite(asOlga, emailFor('sam'), 'STAFF');
check('the owner invites someone as staff', invited.data?.inviteStoreMember?.role === 'STAFF', errorOf(invited));
const expiresIn = Math.round((Date.parse(invited.data?.inviteStoreMember?.expiresAt) - Date.now()) / 86_400_000);
check('the invitation expires in 7 days', expiresIn === 7, `${expiresIn} days`);
check('the invitation has a sign-in link', /\/dashboard\/$/.test(invited.data?.inviteStoreMember?.link ?? ''));
const again = await invite(asOlga, emailFor('sam'), 'STAFF');
check('inviting the same email again keeps one invitation', again.data?.inviteStoreMember?.id === invited.data?.inviteStoreMember?.id);
check('inviting a member is refused', /already on the team/.test(errorOf(await invite(asOlga, olga.email, 'STAFF'))));

let mail;
for (let attempt = 0; attempt < 30 && !mail; attempt++) {
    await sleep(500);
    const file = readdirSync(mailbox).find(name => name.includes(`sam-${stamp}`));
    mail = file && JSON.parse(readFileSync(join(mailbox, file), 'utf8'));
}
check('the invitation is emailed', mail?.subject?.includes('Olga Outfitters') && mail?.body?.includes('/dashboard/'), mail?.subject);

const sam = await person('sam');
check('the invitee joins as staff by signing in', sam.result?.channels?.some(c => c.code === store?.code));
const samPermissions = await storePermissions(sam, store);
check("staff don't get ManageStore", samPermissions.length > 0 && !samPermissions.includes('ManageStore'), samPermissions.length);
check('the invitation is no longer open', !(await team())?.invitations?.length);
const asSam = at(sam, store);
check('staff see the catalog', !!(await asSam('{ products(options: { take: 1 }) { totalItems } }')).data?.products);
check("staff can't see the team", forbidden(await asSam(TEAM)));
check("staff can't change the store's details", forbidden(await asSam('mutation { updateStoreProfile(input: { name: "Sam\'s" }) { name } }')));

const members = (await team())?.members ?? [];
const olgaId = members.find(m => m.emailAddress === olga.email)?.administratorId;
const samId = members.find(m => m.emailAddress === sam.email)?.administratorId;
check('the owner promotes staff to owner', (await setRole(asOlga, samId, 'OWNER')).data?.updateStoreMemberRole?.role === 'OWNER');
check('the promotion applies on their next request', (await storePermissions(sam, store)).includes('ManageStore'));
check('an owner steps down to staff while another owner remains', (await setRole(asOlga, olgaId, 'STAFF')).data?.updateStoreMemberRole?.role === 'STAFF');
check('the last owner cannot step down', /at least one owner/.test(errorOf(await setRole(asSam, samId, 'STAFF'))));
check('the last owner cannot leave', /at least one owner/.test(errorOf(await remove(asSam, samId))));

check('an owner removes a member', (await remove(asSam, olgaId)).data?.removeStoreMember === true);
check('removal applies on their next request', forbidden(await asOlga('{ products(options: { take: 1 }) { totalItems } }')));
const own = await gql('mutation { createStore(input: { name: "Olga Again", locale: "en-US" }) { code } }', { bearer: olga.bearer });
check('a removed member can still create their own store', !!own.data?.createStore?.code, errorOf(own));

const rita = emailFor('rita');
const ritaInvite = (await invite(asSam, rita, 'OWNER')).data?.inviteStoreMember;
await asSam('mutation($id: ID!) { revokeStoreInvitation(id: $id) { id } }', { id: ritaInvite?.id });
check('a revoked invitation does nothing', !(await person('rita')).result?.channels?.some(c => c.code === store?.code));

const eveInvite = (await invite(asSam, emailFor('eve'), 'STAFF')).data?.inviteStoreMember;
execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qc', `UPDATE store_invitation SET "expiresAt" = "expiresAt" - interval '8 days' WHERE id = ${Number(eveInvite?.id)}`]);
check('an expired invitation does nothing', !(await person('eve')).result?.channels?.some(c => c.code === store?.code));
check('an expired invitation is listed as expired', (await asSam(TEAM)).data?.storeTeam?.invitations?.some(i => i.id === eveInvite?.id && i.expired));

const zoe = await person('zoe');
await invite(asSam, zoe.email, 'OWNER');
const zoeJoined = await person('zoe');
const asZoe = at(zoeJoined, store);
const owners = (await asSam(TEAM)).data?.storeTeam?.members ?? [];
const zoeId = owners.find(m => m.emailAddress === zoe.email)?.administratorId;
const race = await Promise.all([remove(asSam, zoeId), remove(asZoe, samId)]);
const removed = race.filter(result => result.data?.removeStoreMember === true).length;
const survivor = race[0].data?.removeStoreMember ? sam : zoeJoined;
const left = (await at(survivor, store)(TEAM)).data?.storeTeam?.members ?? [];
check(
    'two owners removing each other at once: one stays',
    removed === 1 && left.filter(m => m.role === 'OWNER').length === 1,
    race.map(r => r.data?.removeStoreMember ?? errorOf(r)).join(' | '),
);

const northAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
check("another store's admin can't see the team", forbidden(await gql(TEAM, { token: store.token, bearer: northAdmin.token })));
check(
    "another store's admin can't invite to it",
    forbidden(await invite((query, variables) => gql(query, { token: store.token, bearer: northAdmin.token, variables }), 'x@example.com', 'OWNER')),
);

console.log(failures ? `${failures} team check(s) failed` : 'All team checks passed');
process.exit(failures ? 1 : 0);
