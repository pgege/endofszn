// Reads the emails the messaging service delivered locally, from Mailpit's API (http://localhost:8025), for checks.

const base = () => (process.env.MAILPIT_URL ?? `http://localhost:${process.env.MAILPIT_WEB_PORT ?? 8025}`).replace(/\/$/, '');

/**
 * The newest email to `to` whose subject matches, waiting up to `timeoutMs` for it to arrive.
 * Returns { subject, html, text, from, to, headers } or undefined.
 */
export async function findEmail({ to, subject }, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const response = await fetch(`${base()}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=20`).catch(() => null);
        if (response?.ok) {
            const { messages = [] } = await response.json();
            const match = messages.find(message => !subject || (subject instanceof RegExp ? subject.test(message.Subject) : message.Subject.includes(subject)));
            if (match) {
                const detail = await (await fetch(`${base()}/api/v1/message/${match.ID}`)).json();
                const headers = await (await fetch(`${base()}/api/v1/message/${match.ID}/headers`)).json();
                return { subject: detail.Subject, html: detail.HTML, text: detail.Text, from: detail.From, to: detail.To.map(entry => entry.Address), headers };
            }
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    return undefined;
}
