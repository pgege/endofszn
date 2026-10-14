type AuthConfig = { accountsOrigin: string; adminOrigin: string };

let config: Promise<AuthConfig> | undefined;

export const signOut = { inProgress: false };

export function authConfig(): Promise<AuthConfig> {
    config ??= fetch('/api/auth/config', { headers: { accept: 'application/json' } }).then(res => {
        if (!res.ok) {
            config = undefined;
            throw new Error('Sign-in is unavailable right now. Please try again.');
        }
        return res.json() as Promise<AuthConfig>;
    });
    return config;
}

export async function hubUrl(page: 'signin' | 'signout', returnPath: string): Promise<string> {
    const { accountsOrigin, adminOrigin } = await authConfig();
    const params = new URLSearchParams({ audience: 'merchant', return: `${adminOrigin}${returnPath}` });
    return `${accountsOrigin}/${page}?${params}`;
}

export function dashboardPath(value: string | null | undefined): string {
    return value && value.startsWith('/dashboard') ? value : '/dashboard/';
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw Object.assign(new Error(data.message ?? 'Something went wrong. Please try again.'), { status: res.status });
    }
    return data as T;
}

export function selectChannel(channel: { id: string; token: string }) {
    try {
        localStorage.setItem('vendure-selected-channel-token', channel.token);
        const settings = JSON.parse(localStorage.getItem('vendure-user-settings') ?? '{}');
        localStorage.setItem('vendure-user-settings', JSON.stringify({ ...settings, activeChannelId: channel.id }));
    } catch {
        return;
    }
}
