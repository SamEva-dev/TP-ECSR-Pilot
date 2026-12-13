import type { SiteOperationalStatus, SiteProfile } from '../../core/models/sites.models';

export type SiteSort = 'nameAsc' | 'nameDesc' | 'codeAsc' | 'codeDesc';
const normalize = (value: string) => value.trim().toLocaleLowerCase('fr-FR');
const managerKey = (site: SiteProfile): string => site.managerAuthGateUserId?.trim()
  ? `id:${site.managerAuthGateUserId.trim()}`
  : site.manager?.trim() ? `legacy:${normalize(site.manager)}` : '';

export function siteManagerOptions(sites: readonly SiteProfile[], locale: string) {
  const groups = new Map<string, { key: string; name: string; codes: string[] }>();
  for (const site of sites) {
    const key = managerKey(site);
    if (!key || !site.manager?.trim()) continue;
    const group = groups.get(key) ?? { key, name: site.manager.trim(), codes: [] };
    group.codes.push(site.code);
    groups.set(key, group);
  }
  const options = [...groups.values()];
  return options.map(option => ({ key: option.key, label: options.some(other => other.key !== option.key && normalize(other.name) === normalize(option.name))
    ? `${option.name} (${option.codes.join(', ')})` : option.name }))
    .sort((a, b) => a.label.localeCompare(b.label, locale) || a.key.localeCompare(b.key));
}

export function filterAndSortSites(sites: readonly SiteProfile[], query: string, status: 'all' | SiteOperationalStatus,
  manager: string, sort: SiteSort, locale: string): SiteProfile[] {
  const term = normalize(query);
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const byCode = sort === 'codeAsc' || sort === 'codeDesc';
  const direction = sort === 'nameDesc' || sort === 'codeDesc' ? -1 : 1;
  return sites.filter(site => (!term || [site.name, site.city, site.code, site.manager].some(value => normalize(value ?? '').includes(term)))
    && (status === 'all' || site.status === status) && (!manager || managerKey(site) === manager))
    .sort((a, b) => direction * collator.compare(byCode ? a.code : a.name, byCode ? b.code : b.name)
      || collator.compare(a.code, b.code) || a.id.localeCompare(b.id));
}
