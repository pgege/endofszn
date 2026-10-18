import { Button, toast, Tooltip, TooltipContent, TooltipTrigger, useNavigate, useRouterState } from '@vendure/dashboard';
import { Sparkles } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { ASSISTANT_BUTTON_ID, useAssistant } from './assistant-provider';

const SHORTCUT = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘J' : 'Ctrl+J';

export function AssistantButton() {
    const { signedIn, available, open, waiting, toggle, attach } = useAssistant();
    const pathname = useRouterState({ select: state => state.location.pathname });
    const navigate = useNavigate();
    const go = useCallback(
        (path: string) => {
            const [to, query] = path.split('?');
            const search = Object.fromEntries([...new URLSearchParams(query ?? '')].map(([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : value]));
            void navigate({ to, search } as never);
        },
        [navigate],
    );

    useEffect(() => attach({ pathname, navigate: go }), [attach, pathname, go]);

    if (!signedIn) return null;
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <Button
                        id={ASSISTANT_BUTTON_ID}
                        variant="ghost"
                        size="icon"
                        className="relative"
                        aria-label={waiting ? `Assistant, ${waiting} waiting for you` : 'Assistant'}
                        aria-expanded={available ? open : undefined}
                        aria-keyshortcuts="Meta+J Control+J"
                        onClick={available ? toggle : () => toast('Select one of your stores to chat with the assistant')}
                    />
                }
            >
                <Sparkles />
                {waiting > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary" aria-hidden="true" />}
            </TooltipTrigger>
            <TooltipContent>
                Assistant <kbd className="ms-2 font-mono">{SHORTCUT}</kbd>
            </TooltipContent>
        </Tooltip>
    );
}
