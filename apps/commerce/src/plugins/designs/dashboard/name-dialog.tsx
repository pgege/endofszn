import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, toast, useNavigate } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { createDocument, designsKey, duplicateDocument, renameDocument } from './operations';

export type NameAction = { kind: 'create' } | { kind: 'rename' | 'duplicate'; design: { id: string; name: string } };

const COPY = {
    create: { title: 'New design', action: 'Create', description: 'It starts from the storefront template with your store’s brand, as version 1.' },
    duplicate: { title: 'Duplicate the design', action: 'Duplicate', description: 'The copy starts from this design’s latest version. Nothing goes live.' },
    rename: { title: 'Rename the design', action: 'Rename', description: 'Only your team sees design names.' },
};

/** Name a new design, a copy, or rename one. New designs and copies open once made. */
export function NameDialog({ action, onClose }: { action: NameAction | null; onClose: () => void }) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const initial = !action ? '' : action.kind === 'create' ? 'New design' : action.kind === 'duplicate' ? `${action.design.name} copy` : action.design.name;
    const [name, setName] = useState(initial);
    useEffect(() => setName(initial), [initial]);
    const run = useMutation({
        mutationFn: async () => {
            if (!action) return null;
            if (action.kind === 'create') return (await api.mutate(createDocument, { name: name.trim() })).createArtifact.id;
            if (action.kind === 'duplicate') return (await api.mutate(duplicateDocument, { artifactId: action.design.id, name: name.trim() })).duplicateArtifact.id;
            await api.mutate(renameDocument, { artifactId: action.design.id, name: name.trim() });
            return null;
        },
        onSuccess: id => {
            void queryClient.invalidateQueries({ queryKey: designsKey });
            onClose();
            if (id) void navigate({ to: `/designs/${id}` });
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });
    const copy = COPY[action?.kind ?? 'create'];
    return (
        <Dialog open={!!action} onOpenChange={open => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{copy.title}</DialogTitle>
                    <DialogDescription>{copy.description}</DialogDescription>
                </DialogHeader>
                <form
                    className="space-y-2"
                    onSubmit={event => {
                        event.preventDefault();
                        if (name.trim() && !run.isPending) run.mutate();
                    }}
                >
                    <Label htmlFor="design-name">Name</Label>
                    <Input id="design-name" value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} />
                    <DialogFooter className="pt-2">
                        <Button type="button" variant="outline" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={!name.trim() || run.isPending}>
                            {run.isPending ? (action?.kind === 'create' ? 'Creating…' : 'Working…') : copy.action}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
