import { useAuth, useNavigate, useRouterState } from '@vendure/dashboard';
import { type ReactNode, useCallback, useEffect } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';

/**
 * A design opens on its own, outside the dashboard's frame (its route isn't nested in the signed-in layout): the
 * storefront fills the window, with a back button to the dashboard. Because the frame isn't there, this shell does
 * what the frame did for the page: it sends a signed-out person to sign in, and connects the assistant (the frame's
 * toolbar button normally does), so its panel and floating button work here too. A docked panel keeps its side.
 */
export function FocusedShell({ children }: { children: ReactNode }) {
    const { status } = useAuth();
    const pathname = useRouterState({ select: state => state.location.pathname });
    const search = useRouterState({ select: state => state.location.searchStr });
    const navigate = useNavigate();
    const { attach } = useAssistant();

    useEffect(() => {
        if (status === 'unauthenticated') window.location.replace(`/dashboard/signin?redirect=${encodeURIComponent(`${pathname}${search ?? ''}`)}`);
    }, [status, pathname, search]);

    const go = useCallback(
        (path: string) => {
            const [to, query] = path.split('?');
            const params = Object.fromEntries([...new URLSearchParams(query ?? '')].map(([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : value]));
            void navigate({ to, search: params } as never);
        },
        [navigate],
    );
    useEffect(() => attach({ pathname, navigate: go }), [attach, pathname, go]);

    if (status !== 'authenticated') {
        return <div className="flex h-svh items-center justify-center bg-background text-sm text-muted-foreground">Opening the design…</div>;
    }
    return (
        <div
            className="h-svh bg-background text-foreground"
            style={{ paddingLeft: 'var(--endofszn-dock-left, 0px)', paddingRight: 'var(--endofszn-dock-right, 0px)' }}
        >
            {children}
        </div>
    );
}
