import { graphql } from '@/gql';
import { api, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, useAuth } from '@vendure/dashboard';
import { ReactNode, useEffect, useRef, useState } from 'react';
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
                    permissions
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

async function signInWithToken(idToken: string, returnTo: string): Promise<void> {
    const { authenticate } = await api.mutate(authenticateDocument, { idToken });
    if (authenticate.__typename === 'CurrentUser') {
        const store = authenticate.channels.find(item => item.code !== '__default_channel__');
        const platformAdmin = authenticate.channels.some(item => item.permissions.includes('SuperAdmin'));
        if (store) selectChannel(store);
        window.location.replace(store || platformAdmin ? returnTo : '/dashboard/stores/new');
        return;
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

export function CompleteSignIn() {
    const [step, setStep] = useState<{ kind: 'working' } | { kind: 'error'; message: string }>({ kind: 'working' });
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
            .then(({ idToken }) => signInWithToken(idToken, returnTo))
            .catch((err: Error) => setStep({ kind: 'error', message: err.message }));
    }, []);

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
