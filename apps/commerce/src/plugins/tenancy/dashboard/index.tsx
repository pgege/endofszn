import { defineDashboardExtension } from '@vendure/dashboard';
import { CompleteSignIn, SignIn, SignOutRedirect } from './sign-in';

defineDashboardExtension({
    routes: [
        { path: '/signin', authenticated: false, component: () => <SignIn /> },
        { path: '/auth/complete', authenticated: false, component: () => <CompleteSignIn /> },
    ],
    customProviders: [{ id: 'endofszn-sign-out', component: SignOutRedirect }],
});
