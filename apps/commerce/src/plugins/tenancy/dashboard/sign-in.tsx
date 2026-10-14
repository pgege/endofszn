import { graphql } from '@/gql';
import {
    api,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Input,
    Label,
    useAuth,
} from '@vendure/dashboard';
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { dashboardPath, hubUrl, postJson, selectChannel, signOut } from './accounts';

const authenticateDocument = graphql(`
    mutation EndofsznAuthenticate($idToken: String!) {
        authenticate(input: { oidc: { idToken: $idToken } }) {
            __typename
            ... on CurrentUser {
                id
                channels {
                    id
                    code
                    token
                }
            }
            ... on InvalidCredentialsError {
                authenticationError
                message
            }
            ... on ErrorResult {
                message
            }
        }
    }
`);

const NO_STORE_YET = 'NO_STORE_YET';

function Shell({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
    return (
        <div className="flex min-h-svh flex-col items-center justify-center p-6 md:p-10 bg-sidebar">
            <Card className="w-full max-w-sm">
                <CardHeader className="text-center">
                    <CardTitle>{title}</CardTitle>
                    {description && <CardDescription>{description}</CardDescription>}
                </CardHeader>
                {children && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
            </Card>
        </div>
    );
}

async function signInWithToken(idToken: string, returnTo: string): Promise<typeof NO_STORE_YET | undefined> {
    const { authenticate } = await api.mutate(authenticateDocument, { idToken });
    if (authenticate.__typename === 'CurrentUser') {
        const channel =
            authenticate.channels.find(item => item.code !== '__default_channel__') ?? authenticate.channels[0];
        if (channel) selectChannel(channel);
        window.location.replace(returnTo);
        return undefined;
    }
    if (authenticate.__typename === 'InvalidCredentialsError' && authenticate.authenticationError === NO_STORE_YET) {
        return NO_STORE_YET;
    }
    const reason =
        authenticate.__typename === 'InvalidCredentialsError' ? authenticate.authenticationError : undefined;
    throw new Error(reason || ('message' in authenticate ? authenticate.message : 'Sign-in failed'));
}

function SignInAgain({ label = 'Sign in again' }: { label?: string }) {
    return (
        <Button onClick={() => hubUrl('signin', '/dashboard/').then(url => window.location.replace(url))}>
            {label}
        </Button>
    );
}

export function SignIn() {
    const { status } = useAuth();
    const [error, setError] = useState<string>();

    useEffect(() => {
        if (status !== 'authenticated' && status !== 'unauthenticated') return;
        const redirect = new URLSearchParams(window.location.search).get('redirect');
        const returnPath = `/dashboard${redirect?.startsWith('/') ? redirect : '/'}`;
        const timer = setTimeout(() => {
            if (signOut.inProgress) return;
            if (status === 'authenticated') {
                window.location.replace(returnPath);
                return;
            }
            hubUrl('signin', returnPath)
                .then(url => window.location.replace(url))
                .catch((err: Error) => setError(err.message));
        });
        return () => clearTimeout(timer);
    }, [status]);

    if (error) return <Shell title="Sign-in is unavailable" description={error} />;
    return <Shell title="Taking you to sign in…" />;
}

function NameYourStore({ idToken }: { idToken: string }) {
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; expired: boolean }>();

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
            await postJson('/api/merchants', { idToken, storeName: name.trim(), locale: navigator.language });
            await signInWithToken(idToken, '/dashboard/');
        } catch (err) {
            const { message, status } = err as Error & { status?: number };
            setError({ message, expired: status === 401 });
            setBusy(false);
        }
    };

    return (
        <Shell title="Name your store" description="This is the name shoppers see on your storefront.">
            <form onSubmit={submit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                    <Label htmlFor="store-name">Store name</Label>
                    <Input
                        id="store-name"
                        value={name}
                        maxLength={60}
                        autoFocus
                        required
                        onChange={event => setName(event.target.value)}
                    />
                </div>
                {error && <p className="text-sm text-destructive">{error.message}</p>}
                {error?.expired ? (
                    <SignInAgain />
                ) : (
                    <Button type="submit" disabled={busy || !name.trim()}>
                        Create store
                    </Button>
                )}
            </form>
        </Shell>
    );
}

export function CompleteSignIn() {
    const [step, setStep] = useState<
        { kind: 'working' } | { kind: 'name-store'; idToken: string } | { kind: 'error'; message: string }
    >({ kind: 'working' });
    const started = useRef(false);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        const params = new URLSearchParams(window.location.search);
        const code = params.get('code');
        const returnTo = dashboardPath(params.get('return'));
        if (!code) {
            window.location.replace(returnTo);
            return;
        }
        postJson<{ idToken: string }>('/api/auth/handoff/redeem', { code })
            .then(async ({ idToken }) => {
                if ((await signInWithToken(idToken, returnTo)) === NO_STORE_YET) {
                    setStep({ kind: 'name-store', idToken });
                }
            })
            .catch((err: Error) => setStep({ kind: 'error', message: err.message }));
    }, []);

    if (step.kind === 'name-store') return <NameYourStore idToken={step.idToken} />;
    if (step.kind === 'error') {
        return (
            <Shell title="Sign-in didn't finish" description={step.message}>
                <SignInAgain label="Try again" />
            </Shell>
        );
    }
    return <Shell title="Signing you in…" />;
}

export function SignOutRedirect({ children }: { children: ReactNode }) {
    const { status } = useAuth();
    const wasAuthenticated = useRef(false);

    useEffect(() => {
        if (status === 'authenticated') {
            wasAuthenticated.current = true;
        } else if (status === 'unauthenticated' && wasAuthenticated.current) {
            wasAuthenticated.current = false;
            signOut.inProgress = true;
            hubUrl('signout', '/dashboard/').then(url => window.location.replace(url));
        }
    }, [status]);

    return <>{children}</>;
}
