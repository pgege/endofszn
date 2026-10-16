import { ID, idsAreEqual, Region, Zone } from '@vendure/core';

export const PROVINCES: Record<string, Array<[code: string, name: string]>> = {
    US: [
        ['AL', 'Alabama'],
        ['AK', 'Alaska'],
        ['AZ', 'Arizona'],
        ['AR', 'Arkansas'],
        ['CA', 'California'],
        ['CO', 'Colorado'],
        ['CT', 'Connecticut'],
        ['DE', 'Delaware'],
        ['DC', 'District of Columbia'],
        ['FL', 'Florida'],
        ['GA', 'Georgia'],
        ['HI', 'Hawaii'],
        ['ID', 'Idaho'],
        ['IL', 'Illinois'],
        ['IN', 'Indiana'],
        ['IA', 'Iowa'],
        ['KS', 'Kansas'],
        ['KY', 'Kentucky'],
        ['LA', 'Louisiana'],
        ['ME', 'Maine'],
        ['MD', 'Maryland'],
        ['MA', 'Massachusetts'],
        ['MI', 'Michigan'],
        ['MN', 'Minnesota'],
        ['MS', 'Mississippi'],
        ['MO', 'Missouri'],
        ['MT', 'Montana'],
        ['NE', 'Nebraska'],
        ['NV', 'Nevada'],
        ['NH', 'New Hampshire'],
        ['NJ', 'New Jersey'],
        ['NM', 'New Mexico'],
        ['NY', 'New York'],
        ['NC', 'North Carolina'],
        ['ND', 'North Dakota'],
        ['OH', 'Ohio'],
        ['OK', 'Oklahoma'],
        ['OR', 'Oregon'],
        ['PA', 'Pennsylvania'],
        ['RI', 'Rhode Island'],
        ['SC', 'South Carolina'],
        ['SD', 'South Dakota'],
        ['TN', 'Tennessee'],
        ['TX', 'Texas'],
        ['UT', 'Utah'],
        ['VT', 'Vermont'],
        ['VA', 'Virginia'],
        ['WA', 'Washington'],
        ['WV', 'West Virginia'],
        ['WI', 'Wisconsin'],
        ['WY', 'Wyoming'],
    ],
    CA: [
        ['AB', 'Alberta'],
        ['BC', 'British Columbia'],
        ['MB', 'Manitoba'],
        ['NB', 'New Brunswick'],
        ['NL', 'Newfoundland and Labrador'],
        ['NS', 'Nova Scotia'],
        ['NT', 'Northwest Territories'],
        ['NU', 'Nunavut'],
        ['ON', 'Ontario'],
        ['PE', 'Prince Edward Island'],
        ['QC', 'Quebec'],
        ['SK', 'Saskatchewan'],
        ['YT', 'Yukon'],
    ],
};

export type RegionKind = 'COUNTRY' | 'STATE_OR_PROVINCE';

export interface TaxRegion {
    code: string;
    name: string;
    kind: RegionKind;
    countryCode: string;
    zoneId: ID;
}

export function regionOf(zone: Zone | undefined | null): Region | undefined {
    return zone?.members?.length === 1 ? zone.members[0] : undefined;
}

export function countryZone(zones: Zone[], countryCode: string): Zone | undefined {
    return zones.find(zone => {
        const region = regionOf(zone);
        return region?.type === 'country' && region.code === countryCode;
    });
}

export function provinceZone(zones: Zone[], countryId: ID, province: string): Zone | undefined {
    const wanted = province.trim().toUpperCase();
    return zones.find(zone => {
        const region = regionOf(zone);
        return (
            region?.type === 'province' &&
            idsAreEqual(region.parentId, countryId) &&
            (region.code === wanted || region.name?.toUpperCase() === wanted)
        );
    });
}

export function taxRegionsOf(zones: Zone[]): TaxRegion[] {
    const countries = new Map<string, Region>();
    for (const zone of zones) {
        const region = regionOf(zone);
        if (region?.type === 'country') countries.set(String(region.id), region);
    }
    const regions: TaxRegion[] = [];
    for (const zone of zones) {
        const region = regionOf(zone);
        if (region?.type === 'country') {
            regions.push({ code: region.code, name: region.name, kind: 'COUNTRY', countryCode: region.code, zoneId: zone.id });
        }
        const country = region?.type === 'province' ? countries.get(String(region.parentId)) : undefined;
        if (region && country && PROVINCES[country.code]) {
            regions.push({
                code: `${country.code}-${region.code}`,
                name: `${region.name}, ${country.name}`,
                kind: 'STATE_OR_PROVINCE',
                countryCode: country.code,
                zoneId: zone.id,
            });
        }
    }
    return regions.sort((a, b) => a.name.localeCompare(b.name));
}
