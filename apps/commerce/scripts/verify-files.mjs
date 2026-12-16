#!/usr/bin/env node
// Large chat files end to end, as the dashboard and the merchant assistant use them: uploads straight to storage
// (start, PUT the parts, complete), the model's view of a file, and files_run in the chat's files sandbox
// (FILES_SANDBOX_PROVIDER). Needs commerce running, the seeded northside store, the sandbox image for the local
// provider (docker build -t endofszn/files-sandbox:local tools/files-sandbox) and test files: a large PDF whose page 12
// mentions "spicy beef patty", a large .xlsx with a Products sheet, and a CSV, in VERIFY_FILES_DIR.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const dir = process.env.VERIFY_FILES_DIR;
if (!dir) throw new Error('Set VERIFY_FILES_DIR to the folder with the test files');
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ''}`);
    if (!ok) failures++;
}

const north = await (await fetch(`${base}/api/commerce/storefront?store=northside`)).json();
const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });

async function gql(query, variables, bearer = owner.token) {
    const res = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'vendure-token': north.token, authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const START = `mutation($c: String!, $n: String!, $s: Int!) { startAssistantFileUpload(conversation: $c, name: $n, size: $s) { file { id status } uploadId partSize parts { number url } } }`;
const COMPLETE = `mutation($id: ID!, $u: String, $p: [AssistantFileUploadedPart!]!) { completeAssistantFileUpload(id: $id, uploadId: $u, parts: $p) { id name size status assistantUrl assistantMimeType } }`;

/** Uploads a file the way the dashboard does: start, PUT the parts straight to storage, complete. */
async function upload(conversation, file) {
    const size = statSync(file).size;
    const started = await gql(START, { c: conversation, n: path.basename(file), s: size });
    if (started.errors) return { error: started.errors[0].message };
    const { file: record, uploadId, partSize, parts } = started.data.startAssistantFileUpload;
    const bytes = readFileSync(file);
    const etags = [];
    for (const part of parts) {
        const body = bytes.subarray((part.number - 1) * partSize, Math.min(size, part.number * partSize));
        const res = await fetch(new URL(part.url, base), { method: 'PUT', body });
        if (!res.ok) return { error: `part ${part.number}: ${res.status}` };
        etags.push({ number: part.number, etag: res.headers.get('etag') ?? '' });
    }
    const done = await gql(COMPLETE, { id: record.id, u: uploadId, p: etags });
    return done.errors ? { error: done.errors[0].message } : { file: done.data.completeAssistantFileUpload, parts: parts.length };
}

async function exchange(conversation) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session: owner.token, actor: 'merchant-assistant', conversation, store: north.token }),
    });
    return (await res.json()).token;
}

async function mcp(token) {
    const client = new Client({ name: 'verify-files', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/merchant`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
}

const run = async (client, command) => {
    const result = await client.callTool({ name: 'files_run', arguments: { command } });
    return { text: result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? '', error: !!result.isError };
};

const me = await gql('{ activeAdministrator { id } }');
const conversation = `admin:${me.data.activeAdministrator.id}:verify-files-${stamp}`;
const pdf = path.join(dir, 'Fahmee Patties.pdf');
const xlsx = path.join(dir, 'product-catalog.xlsx');
const csv = path.join(dir, 'prices.csv');

// Uploads.
const t = Date.now();
const big = await upload(conversation, pdf);
check(`a ${Math.round(statSync(pdf).size / 1024 / 1024)} MB PDF uploads in parts straight to storage`, big.file?.status === 'ready' && big.parts > 1, big.error ?? `${big.parts} parts in ${Math.round((Date.now() - t) / 1000)}s`);
const sheet = await upload(conversation, xlsx);
check('a large .xlsx uploads', sheet.file?.status === 'ready', sheet.error);
const small = await upload(conversation, csv);
check('a small CSV uploads', small.file?.status === 'ready', small.error);
const tooBig = await gql(START, { c: conversation, n: 'huge.pdf', s: 600 * 1024 * 1024 });
check('a file over 500 MB is refused before uploading', /over 500 MB/.test(tooBig.errors?.[0]?.message ?? ''), tooBig.errors?.[0]?.message);
const wrongType = await gql(START, { c: conversation, n: 'tool.exe', s: 1000 });
check('a file type the assistant does not read is refused', /reads pictures/.test(wrongType.errors?.[0]?.message ?? ''), wrongType.errors?.[0]?.message);
const fake = await (async () => {
    const started = await gql(START, { c: conversation, n: 'fake.pdf', s: 11 });
    const { file, parts } = started.data.startAssistantFileUpload;
    const res = await fetch(new URL(parts[0].url, base), { method: 'PUT', body: Buffer.from('not a pdf!!') });
    return gql(COMPLETE, { id: file.id, u: started.data.startAssistantFileUpload.uploadId, p: [{ number: 1, etag: res.headers.get('etag') ?? '' }] });
})();
check("a file that isn't what its name says is refused on completion", /isn't a valid PDF/.test(fake.errors?.[0]?.message ?? ''), fake.errors?.[0]?.message);

// What the model is given when they're attached.
const token = await exchange(conversation);
const asAssistant = async file => {
    const res = await fetch(`${base}${file.assistantUrl}`, { headers: { authorization: `Bearer ${token}` } });
    return { type: res.headers.get('content-type') ?? '', body: (await res.arrayBuffer()).byteLength, text: res.headers.get('content-type')?.startsWith('text/plain') ? await (await fetch(`${base}${file.assistantUrl}`, { headers: { authorization: `Bearer ${token}` } })).text() : '' };
};
const bigView = await asAssistant(big.file);
check('the model gets a note for the large PDF, not 200 MB', big.file.assistantMimeType === 'text/plain' && /files\/Fahmee Patties\.pdf/.test(bigView.text) && /files_run/.test(bigView.text), bigView.text);
const smallView = await asAssistant(small.file);
check('the model gets a small CSV whole', small.file.assistantMimeType === 'text/csv' && smallView.body === statSync(csv).size, `${smallView.type} ${smallView.body} bytes`);

// The sandbox.
const client = await mcp(token);
const listed = await run(client, 'ls -l files');
check('files_run sees the chat files in files/', /Fahmee Patties\.pdf/.test(listed.text) && /product-catalog\.xlsx/.test(listed.text) && /prices\.csv/.test(listed.text), listed.text);
const pages = await run(client, `python3 - <<'EOF'
import pdfplumber
with pdfplumber.open('files/Fahmee Patties.pdf') as pdf:
    print('pages', len(pdf.pages))
    print('found', [i + 1 for i, page in enumerate(pdf.pages) if 'spicy beef patty' in (page.extract_text() or '').lower()])
EOF`);
check('a script reads the PDF and finds the page', /pages 46/.test(pages.text) && /found \[12\]/.test(pages.text), pages.text);
const rendered = await run(client, `python3 - <<'EOF'
import pypdfium2 as pdfium
pdf = pdfium.PdfDocument('files/Fahmee Patties.pdf')
pdf[11].render(scale=1.5).to_pil().save('output/page-12.png')
print('rendered')
EOF`);
const pictureFile = rendered.text.match(/chat file (\d+)\) \(image below\), file: (\/api\/commerce\/assistant-files\/\d+)/);
check('a rendered page comes back as a chat picture the model is shown', !!pictureFile, rendered.text);
if (pictureFile) {
    const png = await fetch(`${base}${pictureFile[2]}?max=1024`, { headers: { authorization: `Bearer ${token}` } });
    check('the picture opens for the assistant', png.ok && /image\//.test(png.headers.get('content-type') ?? ''), `${png.status} ${png.headers.get('content-type')}`);
}
const moved = await run(client, 'ls files | grep -c page-12.png');
check('an output moves to files/ for the next command', /^exit 0\n1/.test(moved.text), moved.text);
const read = await run(client, `python3 - <<'EOF'
import pandas as pd
sheets = pd.read_excel('files/product-catalog.xlsx', sheet_name=None)
for name, frame in sheets.items(): print(name, frame.shape, list(frame.columns))
frame = sheets['Products']
print('bad prices', int(frame['Price'].isna().sum()), 'duplicate SKUs', int(frame['SKU'].duplicated().sum()))
frame.dropna(subset=['Price']).drop_duplicates('SKU').to_csv('work/products.csv', index=False)
EOF`);
check('a script reads every sheet of the .xlsx and checks it', /Products \(110000, 7\)/.test(read.text) && /bad prices 2 duplicate SKUs 1/.test(read.text), read.text);
const kept = await run(client, `wc -l < work/products.csv && head -c 120 work/products.csv`);
check('work/ keeps files between commands', /109998/.test(kept.text), kept.text);
const markitdown = await run(client, 'markitdown files/prices.csv | head -3');
check('markitdown turns a file into text', /SKU/.test(markitdown.text), markitdown.text);
const long = await run(client, 'seq 1 100000');
check('a long answer is cut to its start and end', long.text.length < 22_000 && /characters left out/.test(long.text) && /100000/.test(long.text), `${long.text.length} characters`);
const slow = await run(client, 'sleep 50; echo late');
check('a command is stopped after 45 seconds', /exit 124/.test(slow.text) && !/late/.test(slow.text), slow.text.slice(0, 120));
const failed = await run(client, 'python3 -c "raise SystemExit(3)"');
check('an exit code comes back', /^exit 3/.test(failed.text), failed.text);

// A zip of product photos: unpacked in the sandbox; up to 100 outputs a command, the rest on the next.
const zip = await upload(conversation, path.join(dir, 'product-images.zip'));
check('a zip of photos uploads', zip.file?.status === 'ready', zip.error);
const zipView = await asAssistant(zip.file);
check('the model gets a note for a zip, whatever its size', zip.file.assistantMimeType === 'text/plain' && /zip archive/.test(zipView.text), zipView.text);
const unzipped = await run(
    client,
    [
        "python3 - <<'EOF'",
        'import zipfile',
        "z = zipfile.ZipFile('files/product-images.zip')",
        "print('entries', len(z.infolist()))",
        "z.extractall('work/photos')",
        'EOF',
        'ls work/photos/product-images | wc -l',
    ].join('\n'),
);
check('the zip unpacks into work/', /entries 120/.test(unzipped.text) && /\n\s*120\s*$/.test(unzipped.text), unzipped.text);
const prepared = await run(
    client,
    [
        "python3 - <<'EOF'",
        'from pathlib import Path',
        'from PIL import Image',
        "for photo in sorted(Path('work/photos/product-images').glob('*.jpg')):",
        '    image = Image.open(photo); image.thumbnail((800, 800)); image.save(f"output/{photo.stem}.jpg", quality=82)',
        "print('prepared')",
        'EOF',
    ].join('\n'),
);
const firstBatch = (prepared.text.match(/chat file \d+/g) || []).length;
check('100 outputs come back from one command', firstBatch === 100, `${firstBatch} chat files`);
const rest = await run(client, 'ls output | wc -l');
const restFiles = (rest.text.match(/chat file \d+/g) || []).length;
check('the other 20 come back with the next command', restFiles === 20, `${restFiles} chat files; ${rest.text.split('\n')[1]}`);

// Another chat sees only its own files.
const otherToken = await exchange(`${conversation}-other`);
const other = await mcp(otherToken);
const otherList = await run(other, 'ls files 2>/dev/null | wc -l; ls');
check("another chat's sandbox doesn't have these files", /^exit 0\n0/.test(otherList.text), otherList.text);
await other.close();
const third = await mcp(await exchange(`${conversation}-third`));
const thirdRun = await run(third, 'echo ready');
check("a third chat gets a sandbox: the store's least recently used one is closed", /^exit 0\nready/.test(thirdRun.text), thirdRun.text);
await third.close();

await client.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll chat file checks passed');
process.exit(failures ? 1 : 0);
