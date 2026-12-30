import { ChangeResourceRecordSetsCommand, Route53Client } from '@aws-sdk/client-route-53';
import { config } from '../config';
import type { DnsRecord } from '../providers/email-provider';

/**
 * Publishes a platform domain's records in EndofSzn's Route 53 zone. Only platform domains (ours and stores'
 * `<address>.mail.<env>.endofszn.com`) are written here; a store's own domain is never touched, its owner adds the
 * records. IAM limits the service to this zone.
 */
export class PlatformDns {
  private client = new Route53Client({});

  get enabled(): boolean {
    return Boolean(config.dnsZoneId);
  }

  async publish(records: DnsRecord[]): Promise<void> {
    if (!this.enabled || !records.length) return;
    const own = records.filter(record => insidePlatformDomain(record.host));
    if (own.length !== records.length) throw new Error('Refusing to publish records outside the platform mail domain');
    await this.client.send(
      new ChangeResourceRecordSetsCommand({
        HostedZoneId: config.dnsZoneId,
        ChangeBatch: {
          Comment: 'Messaging: platform sending domain',
          Changes: own.map(record => ({
            Action: 'UPSERT' as const,
            ResourceRecordSet: {
              Name: record.host,
              Type: record.type,
              TTL: 300,
              ResourceRecords: [{ Value: valueOf(record) }],
            },
          })),
        },
      }),
    );
  }
}

/** Route 53 wants TXT values quoted and split into 255-character strings, and MX values with their priority. */
function valueOf(record: DnsRecord): string {
  if (record.type === 'TXT') return (record.value.match(/.{1,255}/g) ?? ['']).map(part => `"${part.replace(/"/g, '\\"')}"`).join(' ');
  if (record.type === 'MX') return `${record.priority ?? 10} ${record.value}`;
  return record.value;
}

/** Whether a host is the platform mail domain or one of its subdomains. */
export function insidePlatformDomain(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  return name === config.platformDomain || name.endsWith(`.${config.platformDomain}`);
}
