/** Path of the page of the weekly sample of the items the filter set aside. */
export function filterSamplePath(locale: string, packId?: string): string {
  return `/${locale}/app/sources/filtered${packId === undefined ? "" : `?${new URLSearchParams({ pack: packId })}`}`;
}
