import { api } from '@vendure/dashboard';
import { abortAssistantFileUploadDocument, completeAssistantFileUploadDocument, startAssistantFileUploadDocument } from './operations';

const PARALLEL = 4;

/**
 * Attaches a file to a chat without sending it through the API: commerce hands back URLs (S3 on AWS, its own upload
 * route locally), the browser PUTs the parts straight to storage, then commerce checks and records the file.
 */
export async function uploadChatFile(conversation: string, file: File, onProgress?: (fraction: number) => void) {
    const started = await api.mutate(startAssistantFileUploadDocument, { conversation, name: file.name, size: file.size });
    const { file: record, uploadId, partSize, parts } = started.startAssistantFileUpload;
    const sent = new Map<number, number>();
    const report = () => onProgress?.([...sent.values()].reduce((sum, bytes) => sum + bytes, 0) / file.size);
    try {
        const etags: Array<{ number: number; etag: string }> = [];
        const queue = [...parts];
        const worker = async () => {
            for (let part = queue.shift(); part; part = queue.shift()) {
                const start = (part.number - 1) * partSize;
                const body = file.slice(start, Math.min(file.size, start + partSize));
                const response = await fetch(part.url, { method: 'PUT', body });
                if (!response.ok) throw new Error(`${file.name} couldn't be uploaded (${response.status})`);
                etags.push({ number: part.number, etag: response.headers.get('ETag') ?? '' });
                sent.set(part.number, body.size);
                report();
            }
        };
        await Promise.all(Array.from({ length: Math.min(PARALLEL, parts.length) }, worker));
        const completed = await api.mutate(completeAssistantFileUploadDocument, { id: record.id, uploadId, parts: etags });
        return completed.completeAssistantFileUpload;
    } catch (error) {
        await api.mutate(abortAssistantFileUploadDocument, { id: record.id }).catch(() => undefined);
        throw error;
    }
}
