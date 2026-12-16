import { api } from '@vendure/dashboard';
import { useSyncExternalStore } from 'react';
import { abortAssistantFileUploadDocument, completeAssistantFileUploadDocument, startAssistantFileUploadDocument } from './operations';

/**
 * Attaches a file to a chat without sending it through the API: commerce hands back URLs (S3 on AWS, its own upload
 * route locally), the browser PUTs the file straight to storage, then commerce checks and records it.
 *
 * Built for slow connections: files over 8 MB go in 8 MB parts, 4 at a time, and a part that fails is retried on its
 * own (a dropped connection costs one part, not the file). Progress is real (XHR upload events) and shown by the
 * input (UploadStatus), since CopilotKit's attachment chip only shows a spinner.
 */

const PARALLEL = 4;
const RETRIES = 4;

export interface UploadProgress {
    id: string;
    name: string;
    sent: number;
    total: number;
    state: 'uploading' | 'finishing' | 'failed';
    error?: string;
}

const uploads = new Map<string, UploadProgress>();
const listeners = new Set<() => void>();
let snapshot: UploadProgress[] = [];

function publish() {
    snapshot = [...uploads.values()];
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The uploads in progress (and ones that just failed), for the input's status line. */
export function useChatUploads(): UploadProgress[] {
    return useSyncExternalStore(subscribe, () => snapshot);
}

// Closing the tab mid-upload loses it, so the browser asks first while anything is still uploading.
function warnBeforeLeaving(event: BeforeUnloadEvent) {
    if ([...uploads.values()].some(upload => upload.state !== 'failed')) event.preventDefault();
}
if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnBeforeLeaving);

/** PUTs one part with progress; resolves with its ETag. Network failures and 5xx/429 answers are retried by the caller. */
function putPart(url: string, body: Blob, onProgress: (sent: number) => void): Promise<string> {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('PUT', url);
        request.upload.onprogress = event => onProgress(event.loaded);
        request.onload = () => {
            if (request.status >= 200 && request.status < 300) resolve(request.getResponseHeader('ETag') ?? '');
            else reject(Object.assign(new Error(`storage answered ${request.status}`), { retry: request.status >= 500 || request.status === 429 }));
        };
        request.onerror = () => reject(Object.assign(new Error('the connection dropped'), { retry: true }));
        request.ontimeout = () => reject(Object.assign(new Error('the upload timed out'), { retry: true }));
        request.send(body);
    });
}

async function withRetries<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await work();
        } catch (error) {
            if (attempt >= RETRIES || !(error as { retry?: boolean }).retry) throw error;
            await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt + Math.random() * 500));
        }
    }
}

export async function uploadChatFile(conversation: string, file: File) {
    const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
    const progress: UploadProgress = { id: key, name: file.name, sent: 0, total: file.size, state: 'uploading' };
    uploads.set(key, progress);
    publish();
    let recordId: string | undefined;
    try {
        const started = await api.mutate(startAssistantFileUploadDocument, { conversation, name: file.name, size: file.size });
        const { file: record, uploadId, partSize, parts } = started.startAssistantFileUpload;
        recordId = record.id;
        const sent = new Map<number, number>();
        const report = () => {
            progress.sent = [...sent.values()].reduce((sum, bytes) => sum + bytes, 0);
            publish();
        };
        const etags: Array<{ number: number; etag: string }> = [];
        const queue = [...parts];
        const worker = async () => {
            for (let part = queue.shift(); part; part = queue.shift()) {
                const { number, url } = part;
                const start = (number - 1) * partSize;
                const body = file.slice(start, Math.min(file.size, start + partSize));
                const etag = await withRetries(() =>
                    putPart(url, body, bytes => {
                        sent.set(number, bytes);
                        report();
                    }),
                );
                sent.set(number, body.size);
                report();
                etags.push({ number, etag });
            }
        };
        await Promise.all(Array.from({ length: Math.min(PARALLEL, parts.length) }, worker));
        progress.state = 'finishing';
        publish();
        const completed = await api.mutate(completeAssistantFileUploadDocument, { id: record.id, uploadId, parts: etags });
        uploads.delete(key);
        publish();
        return completed.completeAssistantFileUpload;
    } catch (error) {
        if (recordId) await api.mutate(abortAssistantFileUploadDocument, { id: recordId }).catch(() => undefined);
        progress.state = 'failed';
        progress.error = `${file.name} couldn't be attached: ${(error as Error).message}. Try again.`;
        publish();
        setTimeout(() => {
            uploads.delete(key);
            publish();
        }, 10_000);
        throw new Error(progress.error);
    }
}
