// Attaches a file to an assistant chat the way the dashboard does: start the upload, PUT the parts straight to storage
// (S3 on AWS, commerce's signed route locally), then complete it. Returns { file } or { error }.
export async function uploadChatFile({ base, storeToken, bearer, conversation, name, bytes }) {
    const gql = async (query, variables) => {
        const headers = { 'content-type': 'application/json', authorization: `Bearer ${bearer}`, ...(storeToken ? { 'vendure-token': storeToken } : {}) };
        return (await fetch(`${base}/admin-api`, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })).json();
    };
    const started = await gql(
        'mutation($c: String!, $n: String!, $s: Int!) { startAssistantFileUpload(conversation: $c, name: $n, size: $s) { file { id } uploadId partSize parts { number url } } }',
        { c: conversation, n: name, s: bytes.length },
    );
    if (started.errors?.length) return { error: started.errors[0].message };
    const { file, uploadId, partSize, parts } = started.data.startAssistantFileUpload;
    const etags = [];
    for (const part of parts) {
        const body = bytes.subarray((part.number - 1) * partSize, Math.min(bytes.length, part.number * partSize));
        const res = await fetch(new URL(part.url, base), { method: 'PUT', body });
        if (!res.ok) return { error: `part ${part.number} answered ${res.status}` };
        etags.push({ number: part.number, etag: res.headers.get('etag') ?? '' });
    }
    const done = await gql(
        'mutation($id: ID!, $u: String, $p: [AssistantFileUploadedPart!]!) { completeAssistantFileUpload(id: $id, uploadId: $u, parts: $p) { id name mimeType size url status assistantUrl assistantMimeType } }',
        { id: file.id, u: uploadId, p: etags },
    );
    return done.errors?.length ? { error: done.errors[0].message } : { file: done.data.completeAssistantFileUpload };
}
