import { graphql } from '@/gql';
import { useQuery } from '@tanstack/react-query';
import {
    api,
    Badge,
    DashboardBaseWidget,
    EmptyState,
    ErrorState,
    INSIGHTS_WIDGET_QUERY_KEY,
    LoadingState,
    Tabs,
    TabsList,
    TabsTrigger,
    useWidgetConfig,
} from '@vendure/dashboard';
import { Gauge, MousePointerClick } from 'lucide-react';
import type { ReactNode } from 'react';

const funnelDocument = graphql(`
    query EndofsznStorefrontFunnel($days: Int!) {
        storefrontFunnel(days: $days) {
            days
            visitors
            conversionRate
            steps {
                type
                label
                visitors
                fromPrevious
            }
        }
    }
`);

const webVitalsDocument = graphql(`
    query EndofsznStorefrontWebVitals($days: Int!) {
        storefrontWebVitals(days: $days) {
            metric
            device
            p75
            samples
            rating
        }
    }
`);

const PERIODS = [7, 30, 90];
const CONSENT_NOTE = 'Only visitors who allowed analytics where consent is needed.';
const METRICS = [
    {
        metric: 'LCP',
        label: 'Largest content shown',
        format: (value: number) => `${(value / 1000).toFixed(1)} s`,
    },
    {
        metric: 'INP',
        label: 'Response to taps and clicks',
        format: (value: number) => `${Math.round(value)} ms`,
    },
    {
        metric: 'CLS',
        label: 'Layout shift',
        format: (value: number) => value.toFixed(2),
    },
];
const RATINGS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' }> = {
    good: { label: 'Good', variant: 'success' },
    'needs-improvement': { label: 'Needs work', variant: 'warning' },
    poor: { label: 'Poor', variant: 'destructive' },
};

const percent = (value: number | null | undefined) => (value == null ? '–' : `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`);

function usePeriod(fallback: number) {
    const [config, setConfig] = useWidgetConfig<{ days: number }>();
    const days = config.days ?? fallback;
    const tabs = (
        <Tabs value={String(days)} onValueChange={value => setConfig({ days: Number(value) })}>
            <TabsList>
                {PERIODS.map(period => (
                    <TabsTrigger key={period} value={String(period)}>
                        {period} days
                    </TabsTrigger>
                ))}
            </TabsList>
        </Tabs>
    );
    return { days, tabs };
}

function Centered({ children }: { children: ReactNode }) {
    return <div className="flex h-full w-full items-center justify-center">{children}</div>;
}

export function StorefrontFunnelWidget() {
    const { days, tabs } = usePeriod(30);
    const { data, isPending, isError, refetch } = useQuery({
        queryKey: [INSIGHTS_WIDGET_QUERY_KEY, 'endofszn-storefront-funnel', days],
        queryFn: () => api.query(funnelDocument, { days }),
    });
    const funnel = data?.storefrontFunnel;
    const top = funnel?.steps[0]?.visitors ?? 0;
    return (
        <DashboardBaseWidget
            id="endofszn-storefront-funnel"
            title="Storefront funnel"
            description={`Visitors at each step, last ${days} days. ${CONSENT_NOTE}`}
            actions={tabs}
        >
            {isPending ? (
                <Centered>
                    <LoadingState variant="spinner" label="Loading the funnel…" />
                </Centered>
            ) : isError ? (
                <Centered>
                    <ErrorState className="border-0" title="We couldn't load the funnel" onRetry={() => refetch()} retryLabel="Try again" />
                </Centered>
            ) : !funnel?.visitors ? (
                <Centered>
                    <EmptyState
                        className="border-0"
                        illustration={null}
                        icon={<MousePointerClick />}
                        title="No visits recorded yet"
                        description="Visits to the storefront show here once shoppers arrive."
                    />
                </Centered>
            ) : (
                <div className="space-y-3">
                    <ol className="space-y-2.5">
                        {funnel.steps.map(step => (
                            <li key={step.type} className="space-y-1">
                                <div className="flex items-baseline justify-between gap-2 text-sm">
                                    <span>{step.label}</span>
                                    <span className="tabular-nums">
                                        {step.visitors.toLocaleString()}
                                        {step.fromPrevious != null && (
                                            <span className="text-muted-foreground ml-1.5 text-xs">{percent(step.fromPrevious)}</span>
                                        )}
                                    </span>
                                </div>
                                <div className="bg-muted h-1.5 rounded-full">
                                    <div
                                        className="bg-primary h-1.5 rounded-full"
                                        style={{
                                            width: `${top ? Math.max((step.visitors / top) * 100, step.visitors ? 2 : 0) : 0}%`,
                                        }}
                                    />
                                </div>
                            </li>
                        ))}
                    </ol>
                    <p className="text-muted-foreground text-sm">{percent(funnel.conversionRate)} of visitors placed an order.</p>
                </div>
            )}
        </DashboardBaseWidget>
    );
}

export function StorefrontWebVitalsWidget() {
    const { days, tabs } = usePeriod(30);
    const { data, isPending, isError, refetch } = useQuery({
        queryKey: [INSIGHTS_WIDGET_QUERY_KEY, 'endofszn-storefront-web-vitals', days],
        queryFn: () => api.query(webVitalsDocument, { days }),
    });
    const vitals = data?.storefrontWebVitals ?? [];
    return (
        <DashboardBaseWidget
            id="endofszn-storefront-web-vitals"
            title="Speed for real shoppers"
            description={`Core Web Vitals from real visits, the 75th percentile, last ${days} days. ${CONSENT_NOTE}`}
            actions={tabs}
        >
            {isPending ? (
                <Centered>
                    <LoadingState variant="spinner" label="Loading speed…" />
                </Centered>
            ) : isError ? (
                <Centered>
                    <ErrorState className="border-0" title="We couldn't load the speed figures" onRetry={() => refetch()} retryLabel="Try again" />
                </Centered>
            ) : !vitals.length ? (
                <Centered>
                    <EmptyState
                        className="border-0"
                        illustration={null}
                        icon={<Gauge />}
                        title="No speed figures yet"
                        description="They come from shoppers' own visits, so they appear once people visit the storefront."
                    />
                </Centered>
            ) : (
                <table className="w-full text-sm">
                    <thead className="text-muted-foreground text-left text-xs">
                        <tr>
                            <th className="pb-2 font-normal">Measure</th>
                            <th className="pb-2 font-normal">Phones</th>
                            <th className="pb-2 font-normal">Desktops</th>
                        </tr>
                    </thead>
                    <tbody>
                        {METRICS.map(({ metric, label, format }) => (
                            <tr key={metric} className="border-t">
                                <td className="py-2 pr-2">
                                    <div>{label}</div>
                                    <div className="text-muted-foreground text-xs">{metric}</div>
                                </td>
                                {['mobile', 'desktop'].map(device => {
                                    const vital = vitals.find(item => item.metric === metric && item.device === device);
                                    const rating = vital ? RATINGS[vital.rating] : undefined;
                                    return (
                                        <td key={device} className="py-2 pr-2 tabular-nums">
                                            {vital && rating ? (
                                                <div className="space-y-1">
                                                    <div>{format(vital.p75)}</div>
                                                    <Badge variant={rating.variant}>{rating.label}</Badge>
                                                </div>
                                            ) : (
                                                <span className="text-muted-foreground">–</span>
                                            )}
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </DashboardBaseWidget>
    );
}
