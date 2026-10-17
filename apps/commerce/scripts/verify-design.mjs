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

async function gql(api, query, { token, bearer, variables } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
    });
    return { body: await res.json() };
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `design-owner-${stamp}@example.com`, givenName: 'Dana' });
const createStore = async name =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).body.data?.createStore;
const store = await createStore(`Design Co ${stamp % 10000}`);
const other = await createStore(`Elsewhere Co ${stamp % 10000}`);
const asOwner = (query, variables, target = store) => gql('admin-api', query, { token: target.token, bearer: owner.token, variables });
const storefront = (previewToken, target = store) =>
    gql('shop-api', 'query($t: String) { storefrontDesign(previewToken: $t) { revisionId number preview document assets { id preview } } }', {
        token: target.token,
        variables: { t: previewToken },
    }).then(result => result.body.data?.storefrontDesign);

async function uploadAsset(target, name) {
    const form = new FormData();
    form.append(
        'operations',
        JSON.stringify({
            query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id } ... on MimeTypeError { message } } }',
            variables: { input: [{ file: null }] },
        }),
    );
    form.append('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    form.append('0', new Blob([png], { type: 'image/png' }), name);
    const res = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { 'vendure-token': target.token, authorization: `Bearer ${owner.token}`, 'apollo-require-preflight': 'true' },
        body: form,
    });
    return (await res.json()).data?.createAssets?.[0]?.id;
}

const makeCollection = async (target, name) =>
    (
        await asOwner(
            'mutation($input: CreateCollectionInput!) { createCollection(input: $input) { id } }',
            { input: { translations: [{ languageCode: 'en', name, slug: `${name.toLowerCase().replace(/\s+/g, '-')}-${stamp}`, description: '' }], filters: [] } },
            target,
        )
    ).body.data?.createCollection?.id;

const DESIGN_FIELDS = 'document draft { id number changes source author } published { id number } scheduled { id number } scheduledAt';
const DESIGN = `storeDesign { ${DESIGN_FIELDS} }`;
const SAVE = `mutation($input: UpdateStoreDesignDraftInput!) { updateStoreDesignDraft(input: $input) { ${DESIGN_FIELDS} } }`;
const save = async input => (await asOwner(SAVE, { input })).body;

const start = (await asOwner(`{ ${DESIGN} }`)).body.data?.storeDesign;
check(
    'a new store starts from the default design, with nothing saved or live',
    start?.draft === null && start.published === null && start.document?.templates?.home?.sections?.[0]?.type === 'catalog',
);
const library = (await asOwner('{ designSections { document sections { type label schema } fonts } }')).body.data?.designSections;
check(
    'the section library describes every section and the document',
    library?.sections?.map(section => section.type).join(',') === 'hero,featured-collection,collection-list,image-with-text,rich-text,catalog' &&
        library.sections[0].schema?.properties?.heading &&
        library.document?.properties?.tokens &&
        library.fonts.includes('Georgia'),
);
check('shoppers see the default storefront', (await storefront()) === null);

const assetId = await uploadAsset(store, `hero-${stamp}.png`);
const otherAssetId = await uploadAsset(other, `elsewhere-${stamp}.png`);
const collectionId = await makeCollection(store, 'New Season');
const otherCollectionId = await makeCollection(other, 'Elsewhere');
check('an image and a collection to design with', !!assetId && !!collectionId && !!otherAssetId && !!otherCollectionId);

const design = home => ({
    tokens: { color: { primary: { $value: '#1D4ED8' } }, font: { heading: { $value: 'Georgia' } } },
    header: { announcement: { text: 'Free shipping over $75' }, links: [{ label: 'Our story', link: '/pages/story' }] },
    footer: { text: 'Made in small batches.', links: [{ label: 'Instagram', link: 'https://instagram.com/designco' }] },
    templates: { home: { sections: home } },
    pages: [{ slug: 'story', title: 'Our story', sections: [{ id: 'story-text', type: 'rich-text', settings: { text: 'We started in a garage.' } }] }],
    notes: 'Calm, editorial, blue.',
});
const hero = (heading, extra = {}) => ({ id: 'hero', type: 'hero', settings: { heading, image: `asset:${assetId}`, buttonLabel: 'Shop now', buttonLink: '/shop', ...extra } });
const featured = { id: 'new-season', type: 'featured-collection', settings: { collection: `collection:${collectionId}`, limit: 4 } };

for (const [label, document, pattern] of [
    ['a section the library does not have', design([{ id: 'x', type: 'carousel', settings: {} }]), /section type from the library/],
    ['a misspelt setting', design([{ id: 'hero', type: 'hero', settings: { heading: 'Hi', buttonUrl: '/shop' } }]), /buttonUrl/],
    ['a button without a link', design([{ id: 'hero', type: 'hero', settings: { heading: 'Hi', buttonLabel: 'Shop' } }]), /both a label and a link/],
    ['unreadable text colours', { ...design([featured]), tokens: { color: { primary: { $value: '#1D4ED8' }, background: { $value: '#FFFFFF' }, text: { $value: '#EEEEEE' } } } }, /contrast/],
    ["another store's collection", design([{ ...featured, settings: { collection: `collection:${otherCollectionId}` } }]), /collection:\d+ isn't in this store/],
    ["another store's image", design([hero('Hi', { image: `asset:${otherAssetId}` })]), /asset:\d+ isn't in this store/],
    ['an empty home page', design([]), /at least one section/],
]) {
    check(`${label} is refused`, pattern.test(errorOf(await save({ document }))), errorOf(await save({ document })).slice(0, 160));
}

const first = (await save({ document: design([hero('New season'), featured]), note: 'First draft' })).data?.updateStoreDesignDraft;
check(
    'the owner saves a draft as revision 1',
    first?.draft?.number === 1 && first.draft.source === 'dashboard' && first.draft.author?.startsWith('Dana') && first.document.templates.home.sections.length === 2,
    JSON.stringify(first?.draft),
);
check(
    'its changes are described in words',
    first?.draft?.changes?.includes('Home page: added Hero “New season”') && first.draft.changes.includes('Added the page Our story (/pages/story)'),
    first?.draft?.changes?.join(' | '),
);
check('defaults are filled in', first?.document?.templates?.home?.sections?.[1]?.settings?.viewAll === true && first.document.tokens.color.primary.$type === 'color');
const same = (await save({ document: first.document, baseRevisionId: first.draft.id })).data?.updateStoreDesignDraft;
check('saving the same design makes no new revision', same?.draft?.number === 1);
const second = (await save({ document: design([hero('Autumn edit'), featured]), baseRevisionId: first.draft.id })).data?.updateStoreDesignDraft;
check('an edit on the latest draft becomes revision 2', second?.draft?.number === 2 && second.draft.changes.join() === 'Home page: Hero “Autumn edit” (heading)', second?.draft?.changes?.join(' | '));
check('an edit on an old draft is refused, so nothing is lost', /changed since you read it/.test(errorOf(await save({ document: design([hero('Stale')]), baseRevisionId: first.draft.id }))));
check('shoppers still see the default storefront', (await storefront()) === null);

const link = (await asOwner('mutation { createDesignPreviewLink { url token expiresAt revision { number } } }')).body.data?.createDesignPreviewLink;
check('a preview link opens the draft on the storefront', link?.revision?.number === 2 && link.url.includes(`?preview=${encodeURIComponent(link.token)}`), link?.url);
const previewed = await storefront(link?.token);
check(
    'the preview shows the draft with its images',
    previewed?.preview === true && previewed.number === 2 && previewed.assets.length === 1 && String(previewed.assets[0].id) === String(assetId),
    JSON.stringify(previewed?.assets),
);
check("the link doesn't work in another store", (await storefront(link?.token, other)) === null);
check('a changed link shows nothing', (await storefront(`${link?.token}x`)) === null);

const PUBLISH = `mutation($id: ID) { publishStoreDesign(revisionId: $id) { published { id number } draft { number } } }`;
const published = (await asOwner(PUBLISH)).body.data?.publishStoreDesign;
check('publishing makes the draft live', published?.published?.number === 2);
const live = await storefront();
check('shoppers see it', live?.preview === false && live.number === 2 && live.document.templates.home.sections[0].settings.heading === 'Autumn edit');

const third = (await save({ document: design([hero('Winter sale'), featured]), baseRevisionId: second.draft.id })).data?.updateStoreDesignDraft;
const SCHEDULE = `mutation($at: DateTime, $id: ID) { scheduleStoreDesign(at: $at, revisionId: $id) { scheduled { number } scheduledAt published { number } } }`;
check('a time in the past is refused', /at least a minute from now/.test(errorOf((await asOwner(SCHEDULE, { at: new Date(Date.now() - 60_000).toISOString() })).body)));
const scheduled = (await asOwner(SCHEDULE, { at: new Date(Date.now() + 3_600_000).toISOString() })).body.data?.scheduleStoreDesign;
check('the owner schedules revision 3', scheduled?.scheduled?.number === 3 && !!scheduled.scheduledAt && scheduled.published.number === 2, JSON.stringify(scheduled));
check('until then shoppers see revision 2', (await storefront())?.number === 2);
psql(`UPDATE store_design SET "scheduledAt" = now() - interval '1 minute' WHERE "channelId" = ${Number(store.id)}`);
const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
const ran = await gql('admin-api', 'mutation { runScheduledTask(id: "endofszn-publish-scheduled-designs") { success } }', { bearer: platform.token });
check('the schedule task runs', ran.body.data?.runScheduledTask?.success === true, errorOf(ran.body));
let afterSchedule;
for (let attempt = 0; attempt < 60 && afterSchedule?.number !== 3; attempt++) {
    afterSchedule = await storefront();
    if (afterSchedule?.number !== 3) await wait(500);
}
check('revision 3 goes live at its time', afterSchedule?.number === 3);
const cleared = (await asOwner(`{ ${DESIGN} }`)).body.data?.storeDesign;
check('and the schedule is cleared', cleared?.scheduled === null && cleared.scheduledAt === null && cleared.published.number === 3);

await save({ document: design([hero('Spring'), featured]), baseRevisionId: third.draft.id });
await asOwner(SCHEDULE, { at: new Date(Date.now() + 3_600_000).toISOString() });
const cancelled = (await asOwner(SCHEDULE, { at: null })).body.data?.scheduleStoreDesign;
check('a schedule can be cancelled', cancelled?.scheduled === null && cancelled.scheduledAt === null);

const REVERT = `mutation($id: ID!) { revertStoreDesign(revisionId: $id) { published { number } draft { number } } }`;
const reverted = (await asOwner(REVERT, { id: second.draft.id })).body.data?.revertStoreDesign;
check('reverting puts revision 2 live again and keeps the draft', reverted?.published?.number === 2 && reverted.draft.number === 4, JSON.stringify(reverted));
check('shoppers see revision 2 again', (await storefront())?.number === 2);
check('revert only goes back', /before the live one/.test(errorOf((await asOwner(REVERT, { id: third.draft.id })).body)));
const compared = (await asOwner('query($a: ID!, $b: ID!) { compareStoreDesignRevisions(fromRevisionId: $a, toRevisionId: $b) }', { a: second.draft.id, b: third.draft.id })).body.data
    ?.compareStoreDesignRevisions;
check('two revisions can be compared', compared?.join() === 'Home page: Hero “Winter sale” (heading)', compared?.join(' | '));
const revisions = (await asOwner('{ storeDesignRevisions(take: 10) { number } }')).body.data?.storeDesignRevisions?.map(revision => revision.number);
check('the history lists every revision, newest first', revisions?.join() === '4,3,2,1', revisions?.join());

let entries = [];
for (let attempt = 0; attempt < 20 && entries.length < 8; attempt++) {
    entries = (await asOwner('{ storeActivity(options: { take: 20, entity: "StoreDesign" }) { items { summary source } } }')).body.data?.storeActivity?.items ?? [];
    if (entries.length < 8) await wait(250);
}
const summaries = entries.map(entry => entry.summary);
check('saving is in the activity log', summaries.some(summary => summary.startsWith('Saved design revision 2: Home page: Hero “Autumn edit” (heading)')), summaries[summaries.length - 1]);
check('so is publishing', summaries.some(summary => summary.startsWith('Published design revision 2: ')));
check('scheduling', summaries.some(summary => /^Scheduled design revision 3 to go live \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/.test(summary)));
check(
    'the scheduled publish, by the system',
    entries.some(entry => entry.summary.startsWith('Published the scheduled design revision 3') && entry.source === 'system'),
);
check('cancelling', summaries.includes('Cancelled the schedule for design revision 4'));
check('and reverting', summaries.some(summary => summary.startsWith('Reverted the storefront to design revision 2: Home page: Hero “Autumn edit” (heading)')));

const one = (await asOwner('query($id: ID!) { storeDesignRevision(id: $id) { number document } }', { id: third.draft.id })).body.data?.storeDesignRevision;
check('one revision can be read with its design', one?.number === 3 && one.document.templates.home.sections[0].settings.heading === 'Winter sale');
const CHECK = 'query($document: JSON!) { storeDesignDraftChanges(document: $document) { changes problems } }';
const preview = (await asOwner(CHECK, { document: design([hero('Summer'), featured]) })).body.data?.storeDesignDraftChanges;
check('a document can be checked against the draft before saving', preview?.changes?.join() === 'Home page: Hero “Summer” (heading)' && preview.problems.length === 0, preview?.changes?.join(' | '));
const invalid = (await asOwner(CHECK, { document: design([{ id: 'x', type: 'carousel', settings: {} }]) })).body.data?.storeDesignDraftChanges;
check('and a bad one says why, without saving', /section type from the library/.test(invalid?.problems?.[0] ?? '') && invalid.changes.length === 0);
const status = (await asOwner('{ storeDesign { publishedAt published { number } } }')).body.data?.storeDesign;
check('the design says when the live revision went live', !!status?.publishedAt && status.published.number === 2);

const REVIEWS = '{ storeDesignReviews(take: 5) { id revisionNumber url summary source findings { issue evidence severity confidence suggestion } } }';
check('a store has no storefront checks until one runs', (await asOwner(REVIEWS, undefined, other)).body.data?.storeDesignReviews?.length === 0);
const checked = (await asOwner('mutation { runStoreDesignReview { id revisionNumber url summary source findings { evidence severity suggestion } } }')).body;
const review = checked.data?.runStoreDesignReview;
check(
    'the owner checks the live storefront',
    review?.source === 'on-demand' && review.revisionNumber === 2 && review.url.endsWith('/') && /to fix/.test(review.summary),
    errorOf(checked) || review?.summary,
);
check(
    'each finding is a fixed check with a severity and a suggestion',
    review?.findings?.length <= 8 && review.findings.every(finding => finding.evidence === 'check' && ['blocker', 'major', 'minor'].includes(finding.severity) && finding.suggestion),
);
check('the newest check is listed first', (await asOwner(REVIEWS)).body.data?.storeDesignReviews?.[0]?.id === review?.id);

const weekly = await gql('admin-api', 'mutation { runScheduledTask(id: "endofszn-weekly-design-brief") { success } }', { bearer: platform.token });
check('the weekly brief task runs', weekly.body.data?.runScheduledTask?.success === true, errorOf(weekly.body));
let weeklyReview;
for (let attempt = 0; attempt < 120 && !weeklyReview; attempt++) {
    await wait(2000);
    weeklyReview = (await asOwner(REVIEWS)).body.data?.storeDesignReviews?.find(entry => entry.source === 'weekly');
}
check('it checks each live storefront', !!weeklyReview && weeklyReview.revisionNumber === 2, weeklyReview?.summary);
let brief;
for (let attempt = 0; attempt < 60 && !brief; attempt++) {
    brief = readdirSync(mailbox)
        .filter(name => name.includes(`design-owner-${stamp}`))
        .map(name => JSON.parse(readFileSync(join(mailbox, name), 'utf8')))
        .find(mail => mail.subject?.startsWith('Your weekly storefront check'));
    if (!brief) await wait(1000);
}
check('and emails the owners a brief', brief?.subject?.includes('Design Co') && brief.body.includes('/dashboard/design'), brief?.subject);
const reviewEntries = (await asOwner('{ storeActivity(options: { take: 5, entity: "StoreDesignReview" }) { items { summary source } } }')).body.data?.storeActivity?.items ?? [];
check(
    'both checks are in the activity log',
    reviewEntries.some(entry => entry.summary.startsWith('Checked the storefront: ')) && reviewEntries.some(entry => entry.summary.startsWith('Ran the weekly storefront check: ')),
    reviewEntries.map(entry => entry.summary).join(' | '),
);

const BRAND = 'query($url: String!) { brandKitFromWebsite(url: $url) { name colors logo } }';
for (const [label, url, pattern] of [
    ['localhost', 'http://localhost/', /isn't a public website/],
    ['a loopback address', 'http://127.0.0.1/', /isn't a public website/],
    ['the cloud metadata address', 'http://169.254.169.254/latest/meta-data/', /isn't a public website/],
    ['a private address', 'http://10.0.0.8/', /isn't a public website/],
    ['an IPv6 loopback', 'http://[::1]/', /isn't a public website/],
    ['a public name that points at this machine', 'http://127.0.0.1.nip.io/', /isn't a public website|couldn't be reached/],
    ['another protocol', 'ftp://example.com/', /Only http and https/],
    ['an unusual port', 'https://example.com:8443/', /standard port/],
    ['an address with a password', 'https://user:secret@example.com/', /standard port/],
]) {
    check(`reading a brand from ${label} is refused`, pattern.test(errorOf((await asOwner(BRAND, { url })).body)), errorOf((await asOwner(BRAND, { url })).body));
}
check(
    'importing a picture from a private address is refused',
    /isn't a public website/.test(errorOf((await asOwner('mutation($url: String!) { importDesignImage(url: $url) { id } }', { url: 'http://192.168.1.10/logo.png' })).body)),
);

await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: `design-staff-${stamp}@example.com`, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: `design-staff-${stamp}@example.com`, givenName: 'Sam' });
const asStaff = (query, variables) => gql('admin-api', query, { token: store.token, bearer: staff.token, variables });
check("staff can't read the design", forbidden((await asStaff(`{ ${DESIGN} }`)).body));
check("staff can't publish", forbidden((await asStaff(PUBLISH)).body));
check("staff can't read a brand kit", forbidden((await asStaff(BRAND, { url: 'https://example.com/' })).body));
check("staff can't run the storefront checks", forbidden((await asStaff('mutation { runStoreDesignReview { id } }')).body));
const untouched = (await asOwner(`{ ${DESIGN} }`, undefined, other)).body.data?.storeDesign;
check("another store's design is untouched", untouched?.draft === null && untouched.published === null);

console.log(failures ? `${failures} design check(s) failed` : 'All design checks passed');
process.exit(failures ? 1 : 0);
