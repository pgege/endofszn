import sharp from 'sharp';
import { PICTURE_JOBS, PictureJob, PictureProvider, PictureRequest } from '../src/plugins/pictures/providers/picture-provider';
import { asPictureError, factsOf, finishPicture, fitPicture, ratioOf, runJob } from '../src/plugins/pictures/providers/picture-tools';
import { PICTURE_PROVIDERS } from '../src/plugins/pictures/providers/router';

const names = (process.env.CHECK_PICTURE_PROVIDERS || 'local')
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);
let failures = 0;

function check(name: string, ok: boolean, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function subject(width: number, height: number): Promise<Buffer> {
    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f4f4f2"/>` +
        `<rect x="${width * 0.3}" y="${height * 0.25}" width="${width * 0.4}" height="${height * 0.5}" rx="24" fill="#1d4ed8"/></svg>`;
    return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

const near = (actual: number, expected: number, tolerance: number) => Math.abs(actual - expected) / expected <= tolerance;

const REQUESTS: Record<PictureJob, Omit<PictureRequest, 'job' | 'picture'>> = {
    generate: { prompt: 'A soft linen texture in warm sand tones, even studio light', aspectRatio: '16:9' },
    'remove-background': {},
    'new-background': { prompt: 'on a light oak table in soft morning light' },
    extend: { aspectRatio: '16:9', prompt: 'more of the same plain light grey studio backdrop' },
    upscale: {},
    replace: { find: 'the blue shape', prompt: 'a green ceramic vase' },
    recolor: { find: 'the blue shape', prompt: 'bright red' },
};

async function checkJob(provider: PictureProvider, job: PictureJob, local: boolean) {
    const label = `${provider.name} ${job}`;
    const source = job === 'upscale' ? await subject(512, 640) : await subject(768, 1024);
    const count = job === 'generate' ? (local ? 2 : 1) : undefined;
    let request: PictureRequest = { job, ...REQUESTS[job], ...(count ? { count } : {}) };
    if (job !== 'generate') {
        const fitted = await fitPicture(source, provider.limits(job), { shrink: job !== 'upscale' });
        if (typeof fitted === 'string') {
            check(`${label}: the test picture fits its limits`, false, fitted);
            return;
        }
        request = { ...request, picture: fitted };
    }
    let result;
    try {
        result = await runJob(provider, request);
    } catch (error) {
        const failure = asPictureError(error);
        check(`${label}: runs`, false, `${failure.kind}: ${failure.message}`);
        return;
    }
    const pictures = await Promise.all(result.pictures.map(finishPicture));
    const facts = await Promise.all(result.pictures.map(factsOf));
    check(`${label}: sends back ${count ?? 1} readable picture${(count ?? 1) > 1 ? 's' : ''}`, pictures.length === (count ?? 1) && facts.every(Boolean));
    check(`${label}: names its model and a cost`, !!result.model && result.costCents >= 0, `${result.model}, ${result.costCents}¢`);
    const [first] = pictures;
    if (!first) return;
    const input = request.picture;
    if (job === 'generate') {
        check(`${label}: has the shape asked for`, near(first.width / first.height, ratioOf('16:9'), 0.06), `${first.width}x${first.height}`);
    } else if (job === 'remove-background') {
        check(`${label}: leaves the background transparent`, first.type === 'image/webp' && !(await sharp(first.data).stats()).isOpaque, first.type);
    } else if (job === 'extend') {
        check(`${label}: reaches the new shape`, near(first.width / first.height, ratioOf('16:9'), 0.03), `${first.width}x${first.height}`);
    } else if (job === 'upscale' && input) {
        check(`${label}: is at least twice as large`, first.width >= input.width * 2 && first.height >= input.height * 2, `${input.width}x${input.height} to ${first.width}x${first.height}`);
    } else if (input) {
        check(`${label}: keeps the picture's shape`, near(first.width / first.height, input.width / input.height, 0.05), `${first.width}x${first.height}`);
        check(`${label}: has no transparency left`, first.type === 'image/jpeg', first.type);
    }
}

async function main() {
    for (const name of names) {
        const make = PICTURE_PROVIDERS[name];
        check(`${name}: is a known provider`, !!make, Object.keys(PICTURE_PROVIDERS).join(', '));
        if (!make) continue;
        const provider = make();
        const local = name === 'local';
        const jobs = provider.jobs();
        check(`${name}: names only known jobs`, jobs.length > 0 && jobs.every(job => PICTURE_JOBS.includes(job)), jobs.join(', '));
        check(`${name}: has a label`, !!provider.label, provider.label);
        for (const job of jobs) {
            const limits = provider.limits(job);
            check(
                `${name} ${job}: declares sane limits`,
                limits.minSide > 0 && limits.maxSide >= limits.minSide && limits.maxPixels >= limits.minSide ** 2 && limits.maxAspect >= 1 && limits.types.length > 0,
            );
        }
        for (const job of jobs) {
            await checkJob(provider, job, local);
        }
        const stopped = await provider.run({ job: 'generate', prompt: 'a plain grey square', aspectRatio: '1:1' }, AbortSignal.abort()).then(
            () => null,
            error => asPictureError(error),
        );
        check(`${name}: a stopped call fails as a picture error`, stopped?.kind === 'failed', stopped ? `${stopped.kind}: ${stopped.message}` : 'it ran');
        if (local) {
            const refused = await runJob(provider, { job: 'generate', prompt: 'test:refuse', aspectRatio: '1:1' }).then(() => null, asPictureError);
            check(`${name}: a refusal comes back as refused`, refused?.kind === 'refused');
            const started = Date.now();
            const busy = await runJob(provider, { job: 'generate', prompt: 'test:busy', aspectRatio: '1:1' }).then(() => null, asPictureError);
            check(`${name}: a busy provider is asked once more, then reported busy`, busy?.kind === 'busy' && Date.now() - started >= 1400, `${Date.now() - started} ms`);
        } else {
            console.log(`SKIP  ${name}: refusals and busy answers can't be triggered on purpose`);
        }
    }
    console.log(failures ? `\n${failures} check(s) failed` : '\nEvery picture provider passed its contract');
    process.exitCode = failures ? 1 : 0;
}

void main();
