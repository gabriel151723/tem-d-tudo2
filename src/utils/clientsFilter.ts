export type ClientCategoryFilter =
  | 'all'
  | 'federal_forcas'
  | 'estado_prefeituras'
  | 'empresas_saude';

export interface FilterableClientItem {
  id: string;
  name: string;
  category: Exclude<ClientCategoryFilter, 'all'>;
  featured: boolean;
}

/**
 * Pure filtering and progressive-disclosure selector for the Major Clients wall.
 * - When category is 'all' and showAll is false: returns only the featured highlights (12).
 * - When category is 'all' and showAll is true: returns all 32 clients.
 * - When a specific institutional category is chosen: returns all matching clients in that category.
 */
export function selectVisibleClients<T extends FilterableClientItem>(
  clients: readonly T[],
  category: ClientCategoryFilter,
  showAll: boolean
): T[] {
  if (category !== 'all') {
    return clients.filter((client) => client.category === category);
  }
  if (showAll) {
    return [...clients];
  }
  return clients.filter((client) => client.featured);
}

/**
 * Pure selector for the subtle horizontal infinite-scrolling marquee of secondary clients.
 * Only shown in the default 'all' collapsed state so secondary logos never duplicate
 * items already expanded in the main grid or filtered by a specific segment.
 */
export function selectSecondaryMarqueeClients<T extends FilterableClientItem>(
  clients: readonly T[],
  category: ClientCategoryFilter,
  showAll: boolean
): T[] {
  if (category !== 'all' || showAll) {
    return [];
  }
  return clients.filter((client) => !client.featured);
}
